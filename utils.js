import GLib from "gi://GLib";
import Soup from "gi://Soup";
import Gio from "gi://Gio";

export const REFRESH_RATE = 60;
export const BARCA_ID = "83";

// We fetch TWO endpoints to ensure we get the full timeline (Past + Future)
export const URL_RESULTS = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${BARCA_ID}/schedule`;
export const URL_FIXTURES = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${BARCA_ID}/schedule?fixture=true`;

export const API = {
  session: new Soup.Session(),

  async fetchSchedule() {
    // 1. Fetch both endpoints in parallel
    const [results, fixtures] = await Promise.all([
      this._fetchUrl(URL_RESULTS),
      this._fetchUrl(URL_FIXTURES),
    ]);

    // 2. Merge them
    let allMatches = [...results, ...fixtures];

    // 3. Deduplicate (remove overlapping matches by ID)
    const unique = [];
    const seen = new Set();
    allMatches.forEach((m) => {
      if (!seen.has(m.id)) {
        unique.push(m);
        seen.add(m.id);
      }
    });

    // 4. Sort Oldest -> Newest
    unique.sort((a, b) => a.date - b.date);

    return unique;
  },

  _fetchUrl(url) {
    return new Promise((resolve) => {
      const msg = Soup.Message.new("GET", url);
      const headers = msg.request_headers || msg.get_request_headers();
      headers.append(
        "User-Agent",
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
      );

      this.session.send_and_read_async(
        msg,
        GLib.PRIORITY_DEFAULT,
        null,
        (session, result) => {
          try {
            if (msg.status_code !== 200) {
              resolve([]);
              return;
            }
            const bytes = session.send_and_read_finish(result);
            const decoder = new TextDecoder();
            const json = JSON.parse(decoder.decode(bytes.get_data()));
            resolve(this._parse(json));
          } catch (e) {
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

          // IDs & Logo
          const getTeamId = (comp) =>
            comp.team && comp.team.id ? comp.team.id : "0";
          const hId = getTeamId(h);
          const aId = getTeamId(a);
          const getLogoUrl = (id) =>
            `https://a.espncdn.com/combiner/i?img=/i/teamlogos/soccer/500/${id}.png&h=200&w=200`;

          // Text Data
          const getAbbr = (comp) =>
            comp.team.abbreviation ||
            comp.team.shortDisplayName.substring(0, 3).toUpperCase();
          const getScore = (comp) =>
            comp.score
              ? comp.score.displayValue || comp.score.value || "0"
              : "";

          // --- STATUS / TIME LOGIC ---
          const statusObj = e.status || c.status;
          const state =
            statusObj && statusObj.type ? statusObj.type.state : "pre";
          let statusDetail = "Sched";

          if (state === "pre") {
            // Upcoming: Show Date (e.g. "12/03")
            const d = new Date(e.date);
            statusDetail = `${d.getDate()}/${d.getMonth() + 1}`;
          } else if (state === "in") {
            // Live: Show Clock (e.g. "35'", "45+2'", "HT")
            statusDetail = statusObj.displayClock || "Live";
          } else {
            // Finished: Show Status (e.g. "FT", "AET", "Pen")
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
    const tmpPath = `/tmp/barca_${id}.png`;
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
