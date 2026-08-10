import GLib from "gi://GLib";
import Soup from "gi://Soup";
import Gio from "gi://Gio";

export const REFRESH_RATE = 30;

// ── ADD / REMOVE TEAMS HERE ──────────────────────────────────────────
// Each entry: { name: "Label", id: "ESPN team ID" }
// Find IDs at: https://www.espn.com/soccer/team/_/id/<ID>/<slug>
export const TRACKED_TEAMS = [
  { name: "Barcelona",  id: "83"  },
  { name: "Spain",      id: "164" },
  { name: "Argentina",  id: "202" },
];
// ─────────────────────────────────────────────────────────────────────

const _baseUrl = (id) =>
  `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${id}/schedule`;
const _fixtureUrl = (id) =>
  `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${id}/schedule?fixture=true`;

export const API = {
  session: new Soup.Session(),

  async fetchSchedule() {
    const fetches = TRACKED_TEAMS.flatMap((t) => [
      this._fetchUrl(_baseUrl(t.id)),
      this._fetchUrl(_fixtureUrl(t.id)),
    ]);

    const arrays = await Promise.all(fetches);
    let allMatches = arrays.flat();

    const unique = [];
    const seen = new Set();
    allMatches.forEach((m) => {
      if (!seen.has(m.id)) {
        unique.push(m);
        seen.add(m.id);
      }
    });

    unique.sort((a, b) => a.date - b.date);

    return unique;
  },

 _fetchUrl(url) {
    return new Promise((resolve) => {
        const msg = Soup.Message.new("GET", url);

        msg.request_headers.append(
            "User-Agent",
            "curl/8.0"
        );
        msg.request_headers.append(
            "Accept",
            "application/json"
        );

        this.session.send_and_read_async(
            msg,
            GLib.PRIORITY_DEFAULT,
            null,
            (session, result) => {
                try {
                    log(`[LiveScores] URL: ${url}`);
                    log(`[LiveScores] HTTP status: ${msg.status_code}`);

                    const bytes = session.send_and_read_finish(result);

                    log(`[LiveScores] Received bytes: ${bytes.get_size()}`);

                    const decoder = new TextDecoder();
                    const text = decoder.decode(bytes.get_data());

                    log(`[LiveScores] Response starts: ${text.substring(0, 100)}`);

                    const json = JSON.parse(text);

                    log(
                        `[LiveScores] Events received: ${
                            Array.isArray(json.events)
                                ? json.events.length
                                : "NOT ARRAY"
                        }`
                    );

                    const parsed = this._parse(json);

                    log(`[LiveScores] Events parsed: ${parsed.length}`);

                    resolve(parsed);
                } catch (e) {
                    logError(e, `[LiveScores] FETCH/PARSE ERROR: ${url}`);
                    resolve([]);
                }
            }
        );
    });
},
  _parse(json) {
    if (!json || !json.events) return [];
    const eventsList = Array.isArray(json.events)
      ? json.events
      : Object.values(json.events);

    return eventsList
      .map((e) => {
        try {
          const c = e.competitions[0];
          let h = c.competitors.find((x) => x.homeAway === "home");
          let a = c.competitors.find((x) => x.homeAway === "away");

          if (!h && c.competitors.length > 0) h = c.competitors[0];
          if (!a && c.competitors.length > 1) a = c.competitors[1];
          if (!h) return null;

          const getTeamId = (comp) =>
            comp.team && comp.team.id ? comp.team.id : "0";
          const hId = getTeamId(h);
          const aId = getTeamId(a);
          const getLogoUrl = (id) =>
            `https://a.espncdn.com/combiner/i?img=/i/teamlogos/soccer/500/${id}.png&h=200&w=200`;

          const getAbbr = (comp) =>
            comp.team.abbreviation ||
            comp.team.shortDisplayName.substring(0, 3).toUpperCase();
          const getScore = (comp) =>
            comp.score
              ? comp.score.displayValue || comp.score.value || "0"
              : "";

          const statusObj = e.status || c.status;
          const state =
            statusObj && statusObj.type ? statusObj.type.state : "pre";
          let statusDetail = "Sched";

          if (state === "pre") {
            // show date as "12/03"
            const d = new Date(e.date);
            statusDetail = `${d.getDate()}/${d.getMonth() + 1}`;
          } else if (state === "in") {
            // show clock as "35'", "45+2'", "HT"
            statusDetail = statusObj.displayClock || "Live";
          } else {
            // show status as "FT", "AET", "Pen"
            statusDetail =
              statusObj && statusObj.type && statusObj.type.shortDetail
                ? statusObj.type.shortDetail
                : "FT";
          }

          return {
            id: e.id,
            date: new Date(e.date),
            status: state,
            statusDetail: statusDetail,
            link: e.links && e.links[0] ? e.links[0].href : null,

            home: getAbbr(h),
            hId: hId,
            hLogo: getLogoUrl(hId),
            hScore: getScore(h),

            away: getAbbr(a),
            aId: aId,
            aLogo: getLogoUrl(aId),
            aScore: getScore(a),
          };
        } catch (err) {
          return null;
        }
      })
      .filter((m) => m !== null);
  },

  loadIcon(id, url, callback) {
    if (!url || !id) return;
    const tmpPath = `/tmp/livescores_${id}.png`;
    const file = Gio.File.new_for_path(tmpPath);

    if (file.query_exists(null)) {
      const icon = new Gio.FileIcon({ file: file });
      callback(icon);
      return;
    }

    const msg = Soup.Message.new("GET", url);
    const headers = msg.request_headers || msg.get_request_headers();
    headers.append(
      "User-Agent",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"
    );

    this.session.send_and_read_async(
      msg,
      GLib.PRIORITY_DEFAULT,
      null,
      (session, result) => {
        try {
          const bytes = session.send_and_read_finish(result);
          if (msg.status_code === 200) {
            const stream = file.replace(
              null,
              false,
              Gio.FileCreateFlags.NONE,
              null
            );
            stream.write_bytes(bytes, null);
            stream.close(null);
            const icon = new Gio.FileIcon({ file: file });
            callback(icon);
          }
        } catch (e) {}
      }
    );
  },
};
