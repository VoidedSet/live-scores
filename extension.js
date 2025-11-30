//888f67b12d6a4ec1afeb7ec30133a707
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup"; // GNOME 46 loads Soup 3.0 automatically now

import {
  Extension,
  gettext as _,
} from "resource:///org/gnome/shell/extensions/extension.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

// ================= CONFIGURATION =================
const API_KEY = "888f67b12d6a4ec1afeb7ec30133a707"; // <--- PASTE KEY
const REFRESH_RATE = 20;
const COMPETITIONS = "PL,PD,CL";
const PANEL_WIDTH = 200;
// =================================================

const Utils = {
  getCacheDir() {
    const path = GLib.build_filenamev([
      GLib.get_tmp_dir(),
      "gnome_football_icons",
    ]);
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
      // console.log(`[LiveScores] Creating directory: ${path}`);
      GLib.mkdir_with_parents(path, 0o755);
    }
    return path;
  },
  getIconPath(teamId) {
    return GLib.build_filenamev([this.getCacheDir(), `${teamId}.svg`]);
  },
};

const TeamWidget = GObject.registerClass(
  class TeamWidget extends St.BoxLayout {
    _init() {
      super._init({
        style_class: "team-box",
        vertical: false,
        y_align: Clutter.ActorAlign.CENTER,
      });
      this._icon = new St.Icon({
        style_class: "system-status-icon",
        icon_size: 16,
        visible: false,
      });
      this._label = new St.Label({
        text: "-",
        y_align: Clutter.ActorAlign.CENTER,
        style: "font-weight: bold; margin: 0 4px;",
        visible: true,
      });
      this.add_child(this._icon);
      this.add_child(this._label);
    }

    update(nameStr, teamId, iconUrl) {
      const localPath = Utils.getIconPath(teamId);

      if (this._isValidImage(localPath)) {
        try {
          const file = Gio.File.new_for_path(localPath);
          const gicon = new Gio.FileIcon({ file: file });
          this._icon.set_gicon(gicon);
          this._icon.show();
          this._label.hide();
        } catch (e) {
          this._showFallback(nameStr);
        }
      } else {
        this._showFallback(nameStr);
        if (iconUrl) {
          this._downloadIcon(iconUrl, localPath, nameStr, teamId);
        }
      }
    }

    _isValidImage(path) {
      if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return false;
      try {
        const file = Gio.File.new_for_path(path);
        const info = file.query_info(
          "standard::size",
          Gio.FileQueryInfoFlags.NONE,
          null
        );
        if (info.get_size() < 100) {
          try {
            file.delete(null);
          } catch (e) {} // Delete corrupted/empty file
          return false;
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    _showFallback(nameStr) {
      this._icon.hide();
      // Use TLA (RMA) if available, otherwise short name chopped to 3 chars
      const abbr = nameStr ? nameStr.substring(0, 3).toUpperCase() : "???";
      this._label.set_text(abbr);
      this._label.show();
    }

    _downloadIcon(url, destPath, name, teamId) {
      if (this._isDownloading) return;
      this._isDownloading = true;

      const session = new Soup.Session();
      const msg = Soup.Message.new("GET", url);
      msg.request_headers.append(
        "User-Agent",
        "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36"
      );

      session.send_and_read_async(
        msg,
        GLib.PRIORITY_DEFAULT,
        null,
        (session, result) => {
          try {
            const bytes = session.send_and_read_finish(result);
            if (msg.status_code === 200) {
              const file = Gio.File.new_for_path(destPath);
              file.replace_contents(
                bytes,
                null,
                false,
                Gio.FileCreateFlags.NONE,
                null
              );

              // Force UI update on main thread
              Main.panel.run_dispose_later(() => {
                this.update(name, teamId, null);
              });
            }
          } catch (e) {
            // console.error(`[LiveScores] Download Exception: ${e}`);
          } finally {
            this._isDownloading = false;
          }
        }
      );
    }
  }
);

const ScoreIndicator = GObject.registerClass(
  class ScoreIndicator extends PanelMenu.Button {
    _init() {
      super._init(0.0, _("Live Scores"));
      this._matches = [];
      this._currentIndex = 0;
      this._pinnedId = null;
      this._detailedMatchData = null;
      this._isLoadingDetails = false;

      this._box = new St.BoxLayout({
        style_class: "panel-status-menu-box",
        vertical: false,
        width: PANEL_WIDTH,
        x_align: Clutter.ActorAlign.CENTER,
      });

      this._team1 = new TeamWidget();
      this._scoreLabel = new St.Label({
        text: "Loading...",
        y_align: Clutter.ActorAlign.CENTER,
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
        style: "text-align: center;",
      });
      this._team2 = new TeamWidget();

      this._box.add_child(this._team1);
      this._box.add_child(this._scoreLabel);
      this._box.add_child(this._team2);
      this.add_child(this._box);

      this.actor.connect("scroll-event", (actor, event) => {
        if (this._matches.length === 0) return Clutter.EVENT_PROPAGATE;
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.UP) {
          this._currentIndex =
            (this._currentIndex - 1 + this._matches.length) %
            this._matches.length;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
          this._currentIndex = (this._currentIndex + 1) % this._matches.length;
        }
        this._updatePanelUI();
        return Clutter.EVENT_STOP;
      });

      this._session = new Soup.Session();
    }

    fetchLiveScore() {
      const url = `https://api.football-data.org/v4/matches?competitions=${COMPETITIONS}`;
      const msg = Soup.Message.new("GET", url);
      msg.request_headers.append("X-Auth-Token", API_KEY);

      this._session.send_and_read_async(
        msg,
        GLib.PRIORITY_DEFAULT,
        null,
        (session, result) => {
          try {
            const bytes = session.send_and_read_finish(result);
            if (msg.status_code !== 200) {
              this._scoreLabel.set_text(`Err ${msg.status_code}`);
              return;
            }

            const decoder = new TextDecoder();
            const json = JSON.parse(decoder.decode(bytes.get_data()));

            if (!json.matches || json.matches.length === 0) {
              this._scoreLabel.set_text("No Games");
              this._matches = [];
              return;
            }

            this._processMatches(json.matches);
          } catch (e) {
            console.error(`[LiveScores] Parse Error: ${e}`);
            this._scoreLabel.set_text("Parse Err");
          }
        }
      );
    }

    fetchMatchDetails(matchId) {
      this._isLoadingDetails = true;
      this._detailedMatchData = null;
      this._buildMenu();

      const url = `https://api.football-data.org/v4/matches/${matchId}`;
      const msg = Soup.Message.new("GET", url);
      msg.request_headers.append("X-Auth-Token", API_KEY);

      this._session.send_and_read_async(
        msg,
        GLib.PRIORITY_DEFAULT,
        null,
        (session, result) => {
          try {
            const bytes = session.send_and_read_finish(result);
            if (msg.status_code === 200) {
              const decoder = new TextDecoder();
              const json = JSON.parse(decoder.decode(bytes.get_data()));
              this._detailedMatchData = json;
            }
          } catch (e) {
            console.error("Detail fetch failed", e);
          } finally {
            this._isLoadingDetails = false;
            this._buildMenu();
          }
        }
      );
    }

    _processMatches(rawMatches) {
      rawMatches.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
      const finished = rawMatches.filter((m) => m.status === "FINISHED");
      const active = rawMatches.filter((m) => m.status !== "FINISHED");
      let displayFinished = finished.slice(-3);
      if (this._pinnedId) {
        const pinnedInFinished = finished.find((m) => m.id === this._pinnedId);
        const alreadyIncluded = displayFinished.find(
          (m) => m.id === this._pinnedId
        );
        if (pinnedInFinished && !alreadyIncluded) {
          displayFinished.push(pinnedInFinished);
          displayFinished.sort(
            (a, b) => new Date(a.utcDate) - new Date(b.utcDate)
          );
        }
      }
      this._matches = [...displayFinished, ...active];
      if (this._pinnedId) {
        const idx = this._matches.findIndex((m) => m.id === this._pinnedId);
        if (idx !== -1) {
          this._currentIndex = idx;
          if (
            !this._detailedMatchData ||
            this._detailedMatchData.id !== this._pinnedId
          ) {
            this.fetchMatchDetails(this._pinnedId);
          }
        }
      } else if (active.length > 0) {
        const firstActiveIdx = this._matches.findIndex(
          (m) => m.status !== "FINISHED"
        );
        this._currentIndex = firstActiveIdx !== -1 ? firstActiveIdx : 0;
      } else {
        this._currentIndex = this._matches.length - 1;
      }
      this._updatePanelUI();
      this._buildMenu();
    }

    _formatMatchStatus(match) {
      const score =
        match.score && match.score.fullTime
          ? match.score.fullTime
          : { home: 0, away: 0 };
      const hScore = score.home !== null ? score.home : 0;
      const aScore = score.away !== null ? score.away : 0;
      let statusText = "";
      let isTime = false;
      if (match.status === "IN_PLAY") statusText = "Live";
      else if (match.status === "PAUSED") statusText = "HT";
      else if (match.status === "FINISHED") statusText = "FT";
      else if (match.status === "SCHEDULED" || match.status === "TIMED") {
        const date = new Date(match.utcDate);
        statusText = date.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        isTime = true;
      } else statusText = match.status;
      return { hScore, aScore, statusText, isTime };
    }

    _updatePanelUI() {
      if (!this._matches[this._currentIndex]) return;
      const match = this._matches[this._currentIndex];
      const { hScore, aScore, statusText, isTime } =
        this._formatMatchStatus(match);
      const centerText = isTime
        ? `${statusText}`
        : `${hScore} - ${aScore} (${statusText})`;
      this._scoreLabel.set_text(centerText);

      // --- UPDATED LOGIC HERE: TLA PRIORITY ---
      const hName =
        match.homeTeam.tla || match.homeTeam.shortName || match.homeTeam.name;
      const aName =
        match.awayTeam.tla || match.awayTeam.shortName || match.awayTeam.name;

      this._team1.update(hName, match.homeTeam.id, match.homeTeam.crest);
      this._team2.update(aName, match.awayTeam.id, match.awayTeam.crest);
    }

    _buildMenu() {
      this.menu.removeAll();
      if (this._matches[this._currentIndex]) {
        const current = this._matches[this._currentIndex];
        const { hScore, aScore, statusText, isTime } =
          this._formatMatchStatus(current);
        let cardItem = new PopupMenu.PopupMenuItem("", { reactive: false });
        let box = new St.BoxLayout({
          vertical: true,
          x_expand: true,
          style: "padding-bottom: 10px;",
        });
        let headerBox = new St.BoxLayout({
          vertical: false,
          x_align: Clutter.ActorAlign.CENTER,
        });
        let scoreStr = isTime ? statusText : `${hScore} - ${aScore}`;
        let titleLabel = new St.Label({
          text: `${current.homeTeam.tla || "Home"}  ${scoreStr}  ${
            current.awayTeam.tla || "Away"
          }`,
          style: "font-size: 1.3em; font-weight: 900; padding: 5px;",
        });
        headerBox.add_child(titleLabel);
        box.add_child(headerBox);
        let statusLabel = new St.Label({
          text: isTime ? "Upcoming" : `[${statusText}]`,
          style: "font-size: 0.9em; color: #888; margin-bottom: 5px;",
          x_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(statusLabel);
        if (this._isLoadingDetails) {
          let loader = new St.Label({
            text: "Loading stats...",
            style: "font-size: 0.8em; color: #888;",
            x_align: Clutter.ActorAlign.CENTER,
          });
          box.add_child(loader);
        } else if (
          this._detailedMatchData &&
          this._detailedMatchData.id === current.id
        ) {
          let goals = this._detailedMatchData.goals || [];
          let referees = this._detailedMatchData.referees || [];
          if (goals.length > 0) {
            let sep = new St.Label({
              text: "--- Goals ---",
              style: "font-size: 0.8em; color: #aaa;",
              x_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(sep);
            goals.forEach((g) => {
              let scorer = g.scorer.name;
              let min = g.minute;
              let team =
                g.team.id === current.homeTeam.id
                  ? current.homeTeam.tla || "H"
                  : current.awayTeam.tla || "A";
              let goalLabel = new St.Label({
                text: `${min}' ${scorer} (${team})`,
                style: "font-size: 0.9em;",
                x_align: Clutter.ActorAlign.CENTER,
              });
              box.add_child(goalLabel);
            });
          } else if (!isTime) {
            let totalScore = hScore + aScore;
            let msg = totalScore > 0 ? "Scorer info pending..." : "No Goals";
            let noGoals = new St.Label({
              text: msg,
              style: "font-size: 0.8em; color: #666;",
              x_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(noGoals);
          }
          if (referees.length > 0) {
            let refLabel = new St.Label({
              text: `Ref: ${referees[0].name}`,
              style: "font-size: 0.7em; color: #666; margin-top: 5px;",
              x_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(refLabel);
          }
        } else if (!isTime) {
          let hint = new St.Label({
            text: "(Click in list to load details)",
            style: "font-size: 0.7em; color: #666;",
            x_align: Clutter.ActorAlign.CENTER,
          });
          box.add_child(hint);
        }
        cardItem.actor.add_child(box);
        this.menu.addMenuItem(cardItem);
      }
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      let listHeader = new PopupMenu.PopupMenuItem(_("Today's Games"), {
        reactive: false,
      });
      listHeader.actor.add_style_class_name("popup-subtitle-menu-item");
      this.menu.addMenuItem(listHeader);
      this._matches.forEach((m, index) => {
        const hName = m.homeTeam.shortName || m.homeTeam.name;
        const aName = m.awayTeam.shortName || m.awayTeam.name;
        const { statusText } = this._formatMatchStatus(m);
        let prefix = index === this._currentIndex ? "▶ " : "";
        let item = new PopupMenu.PopupMenuItem(
          `${prefix}${hName} vs ${aName} [${statusText}]`
        );
        if (m.id === this._pinnedId) {
          let star = new St.Icon({
            icon_name: "starred-symbolic",
            style_class: "system-status-icon",
            icon_size: 14,
            style: "color: #FFD700;",
          });
          item.add_child(star);
        }
        item.connect("activate", () => {
          this._pinnedId = m.id;
          this._currentIndex = index;
          this._updatePanelUI();
          this.fetchMatchDetails(m.id);
        });
        this.menu.addMenuItem(item);
      });
    }
  }
);

export default class IndicatorExampleExtension extends Extension {
  enable() {
    this._indicator = new ScoreIndicator();
    Main.panel.addToStatusArea(this.uuid, this._indicator);
    this._indicator.fetchLiveScore();
    this._timer = GLib.timeout_add_seconds(
      GLib.PRIORITY_DEFAULT,
      REFRESH_RATE,
      () => {
        this._indicator.fetchLiveScore();
        return GLib.SOURCE_CONTINUE;
      }
    );
  }

  disable() {
    if (this._timer) {
      GLib.source_remove(this._timer);
      this._timer = null;
    }
    if (this._indicator) {
      this._indicator.destroy();
      this._indicator = null;
    }
  }
}
