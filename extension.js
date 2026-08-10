import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";

import {
  Extension,
  gettext as _,
} from "resource:///org/gnome/shell/extensions/extension.js";
import { REFRESH_RATE, API } from "./utils.js";

const SimpleScore = GObject.registerClass(
  class SimpleScore extends PanelMenu.Button {
    _init() {
      super._init(0.5, _("Live Scores"));
      this._matches = [];
      this._currentIndex = 0;
      // this.actor.set_style("border: 1px solid rgba(255, 209, 130, 0.97);");

      let box = new St.BoxLayout({
        vertical: false,
        style_class: "panel-status-menu-box",
        style: "spacing: 6px;",
      });

      this._lblStatus = new St.Label({
        text: "--",
        y_align: Clutter.ActorAlign.CENTER,
        style: "color: #bbb; font-size: 0.85em; margin-right: 4px;",
      });

      this._boxHome = new St.BoxLayout({ vertical: false });
      this._iconHome = new St.Icon({
        gicon: null,
        icon_size: 20,
        y_align: Clutter.ActorAlign.CENTER,
      });
      this._lblHome = new St.Label({
        text: "",
        y_align: Clutter.ActorAlign.CENTER,
        style: "font-weight: bold; margin-left: 4px;",
      });
      this._boxHome.add_child(this._iconHome);
      this._boxHome.add_child(this._lblHome);

      this._lblScore = new St.Label({
        text: "-",
        y_align: Clutter.ActorAlign.CENTER,
        style: "font-weight: 800; margin-left: 6px; margin-right: 6px;",
      });

      this._boxAway = new St.BoxLayout({ vertical: false });
      this._lblAway = new St.Label({
        text: "",
        y_align: Clutter.ActorAlign.CENTER,
        style: "font-weight: bold; margin-right: 4px;",
      });
      this._iconAway = new St.Icon({
        gicon: null,
        icon_size: 20,
        y_align: Clutter.ActorAlign.CENTER,
      });
      this._boxAway.add_child(this._lblAway);
      this._boxAway.add_child(this._iconAway);

      box.add_child(this._lblStatus);
      box.add_child(this._boxHome);
      box.add_child(this._lblScore);
      box.add_child(this._boxAway);

      this.add_child(box);

      this.actor.connect("scroll-event", (actor, event) =>
        this._onScroll(event)
      );
      this.actor.connect("button-press-event", () => this._onClick());
    }

    _onClick() {
      if (!this._matches || this._matches.length === 0) {
        this.fetch();
        return Clutter.EVENT_STOP;
      }
      const m = this._matches[this._currentIndex];
      if (m && m.link) Gio.AppInfo.launch_default_for_uri(m.link, null);
      return Clutter.EVENT_STOP;
    }

    _onScroll(event) {
      if (this._matches.length === 0) return Clutter.EVENT_PROPAGATE;

      const direction = event.get_scroll_direction();
      if (direction === Clutter.ScrollDirection.UP) {
        if (this._currentIndex < this._matches.length - 1) {
          this._currentIndex++;
          this._updateDisplay();
        }
      } else if (direction === Clutter.ScrollDirection.DOWN) {
        if (this._currentIndex > 0) {
          this._currentIndex--;
          this._updateDisplay();
        }
      }
      return Clutter.EVENT_STOP;
    }

    async fetch() {
      const matches = await API.fetchSchedule();
      this._process(matches);
    }

    _process(allMatches) {
      this._matches = allMatches;
      if (this._matches.length === 0) {
        return;
      }

      let index = this._matches.findIndex((m) => m.status === "in");
      if (index === -1)
        index = this._matches.findIndex((m) => m.status === "pre");
      if (index === -1) index = this._matches.length - 1;

      this._currentIndex = index;
      this._updateDisplay();
    }

    _updateDisplay() {
      const m = this._matches[this._currentIndex];
      if (!m) return;

      const score = m.status === "pre" ? "vs" : `${m.hScore}-${m.aScore}`;

      this._lblHome.set_text(m.home);
      this._lblAway.set_text(m.away);
      this._lblScore.set_text(score);

      const count = `(${this._currentIndex + 1}/${this._matches.length})`;
      this._lblStatus.set_text(`${m.statusDetail}`);

      API.loadIcon(m.hId, m.hLogo, (gicon) => this._iconHome.set_gicon(gicon));
      API.loadIcon(m.aId, m.aLogo, (gicon) => this._iconAway.set_gicon(gicon));
    }
  }
);

export default class SimpleExtension extends Extension {
  enable() {
    this._indicator = new SimpleScore();
    Main.panel.addToStatusArea(this.uuid, this._indicator);
    this._indicator.fetch();
    this._timer = GLib.timeout_add_seconds(
      GLib.PRIORITY_DEFAULT,
      REFRESH_RATE,
      () => {
        if (this._indicator) this._indicator.fetch();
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
