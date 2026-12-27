// ==UserScript==
// @name         Run & Bun auto-sync
// @namespace    rnb-autosync
// @version      1.4
// @description  Keeps the Run & Bun damage calculator in step with the game in mGBA
// @match        https://rnbcalc.sylmar.dev/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      127.0.0.1
// @run-at       document-idle
// @noframes
// ==/UserScript==

// Using a different copy of the calculator? Add another @match line above.

(function () {
	"use strict";

	const PORT = 38765; // must match PORT in rnb-autosync.lua
	const POLL_MS = 750;
	const FILL_TEAM_ROW = true; // put current party in the calculator's Team row
	const MEGAS = "all"; // "all": every Pokemon that can mega evolve, "held": only if holding its stone, "off"
	const SET_NAME = "Custom Set"; // same name the calculator's own Import uses
	const STORE = "rbAutoSync";

	const page = unsafeWindow;
	const zone = (id) => document.getElementById(id);

	// What we imported last time, keyed by "Species (Set name)".
	let owned = {};
	try {
		owned = JSON.parse(localStorage.getItem(STORE)) || {};
	} catch (e) { /* start fresh */ }

	let rev = "";
	let condition = new Map(); // current HP and status of each party Pokemon
	let busy = false;

	const badge = document.createElement("button");
	badge.type = "button";
	badge.title = "Click to import everything again";
	badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:9999;padding:6px 10px;" +
		"border:0;border-radius:6px;font:13px sans-serif;color:#fff;cursor:pointer";
	document.body.appendChild(badge);

	function show(text, color) {
		badge.textContent = text;
		badge.style.background = color;
	}
	const waiting = () => show("mGBA sync: waiting for the game", "#666");

	function parse(body) {
		const newline = body.indexOf("\n");
		const head = body.slice(0, newline).split(" ");
		if (head[0] !== "RBSYNC") return null;
		const mons = body.slice(newline + 1).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)
			.map((block, i) => {
				// Kept apart from the set, so losing HP doesn't re-import anything.
				const now = block.match(/^Condition: (\d+)\/(\d+) (.+)$/m);
				const text = block.replace(/\n?^Condition: .*$/m, "");
				const live = now && { hp: Number(now[1]), max: Number(now[2]), status: now[3] };
				let species = text.split("\n")[0].split(" @ ")[0].trim();
				// The calculator renames a few forms on import (its spelling, not ours).
				if (page.checkExeptions) species = page.checkExeptions(species);
				const ivs = (text.match(/^IVs:.*$/m) || [""])[0];
				return { species, text, ivs, live, party: i < Number(head[2]) };
			});
		return { rev: head[1], mons };
	}

	// Two of the same species need different set names, or one overwrites the other.
	// IVs never change, so they keep each one on the name it had before.
	function nameSets(mons) {
		const taken = new Set();
		const idOf = (mon) => `${mon.species} (${mon.set})`;
		for (const mon of mons) {
			const match = Object.values(owned).find((o) =>
				o.species === mon.species && o.ivs === mon.ivs && !taken.has(idOf(o)));
			if (match) {
				mon.set = match.set;
				taken.add(idOf(mon));
			}
		}
		for (const mon of mons) {
			for (let n = 1; !mon.set; n++) {
				const set = n === 1 ? SET_NAME : `${SET_NAME} ${n}`;
				if (!taken.has(`${mon.species} (${set})`)) mon.set = set;
			}
			taken.add(idOf(mon));
		}
		return new Map(mons.map((mon) => [idOf(mon), mon]));
	}

	const dex = () => page.calc.SPECIES[9];
	const line = (text, label) => (text.match(new RegExp(`^${label}: (.*)$`, "m")) || [])[1];

	// Mid-battle the game stores a mega evolved Pokemon as its mega form. Undo that,
	// so the normal form doesn't vanish from the calculator until the battle ends.
	function undoMega(mon) {
		if (!/-Mega(-[XY])?$/.test(mon.species)) return mon;
		const base = mon.species.replace(/-Mega(-[XY])?$/, "");
		const before = Object.values(owned).find((o) => o.species === base && o.ivs === mon.ivs);
		const ability = before ? line(before.text, "Ability") : dex()[base] && dex()[base].abilities[0];
		const text = mon.text.replace(mon.species, base)
			.replace(/^Ability: .*$/m, () => `Ability: ${ability}`);
		return { ...mon, species: base, text };
	}

	function megasOf(mon) {
		const held = (mon.text.split("\n")[0].split(" @ ")[1] || "").trim();
		const stones = page.calc.MEGA_STONES || {};
		const forms = Object.keys(stones).filter((stone) => stones[stone] === mon.species)
			.map((stone) => ({ stone, species: `${mon.species}-Mega${/ [XY]$/.test(stone) ? "-" + stone.slice(-1) : ""}` }));
		// Rayquaza needs a move rather than a stone, so it keeps its own item.
		if (mon.species === "Rayquaza" && /^- Dragon Ascent$/m.test(mon.text)) {
			forms.push({ stone: held, species: "Rayquaza-Mega" });
		}
		return forms
			.filter((f) => dex()[f.species] && (MEGAS === "all" || (MEGAS === "held" && f.stone === held)))
			.map((f) => ({
				species: f.species,
				set: mon.set,
				ivs: mon.ivs,
				party: mon.party,
				live: mon.live,
				base: `${mon.species} (${mon.set})`,
				text: [f.stone ? `${f.species} @ ${f.stone}` : f.species, ...mon.text.split("\n").slice(1)].join("\n")
					.replace(/^Ability: .*$/m, () => `Ability: ${dex()[f.species].abilities[0]}`),
			}));
	}

	// Each mega goes right after its normal form and shares its set name.
	function addMegas(named) {
		const all = new Map();
		for (const [id, mon] of named) {
			all.set(id, mon);
			for (const mega of megasOf(mon)) all.set(`${mega.species} (${mega.set})`, mega);
		}
		return all;
	}

	const readSets = () => JSON.parse(localStorage.getItem("customsets") || "{}");

	function removeSets(list) {
		if (!list.length) return;
		const sets = readSets();
		for (const { species, set } of list) {
			const names = species === "Aegislash-Blade" ? [species, "Aegislash-Shield"] : [species];
			for (const name of names) {
				if (sets[name]) {
					delete sets[name][set];
					if (!Object.keys(sets[name]).length) delete sets[name];
				}
				for (const key of Object.keys(page)) {
					if (key.startsWith("SETDEX_") && page[key] && page[key][name]) delete page[key][name][set];
				}
				const icon = zone(name + set);
				if (icon) icon.remove();
			}
		}
		localStorage.setItem("customsets", JSON.stringify(sets));
	}

	// The calculator has no place for megas, so add one between Box and Box 2.
	function megaArea() {
		const box = zone("box-poke-list");
		if (!box || zone("mega-poke-list")) return zone("mega-poke-list");
		const section = document.createElement("div");
		section.innerHTML = '<legend align="center">Megas</legend><div id="mega-poke-list" class="box-poke dropzone"></div>';
		box.parentNode.after(section);
		const area = zone("mega-poke-list");
		// Same drag and drop handlers as the calculator's own boxes.
		for (const event of ["ondragenter", "ondragleave", "ondrop", "ondragover"]) area[event] = box[event];
		// The calculator's search only looks through its own boxes.
		const search = zone("search");
		const filter = () => {
			const query = search.value.trim().toLowerCase();
			for (const icon of area.querySelectorAll("img")) {
				const name = icon.dataset.id.split("(")[0].toLowerCase();
				icon.style.display = name.includes(query) ? "" : "none";
			}
		};
		if (search) for (const event of ["input", "keyup", "change"]) search.addEventListener(event, filter);
		return area;
	}

	const placed = new WeakSet(); // mega icons already sorted, so you can drag them elsewhere

	function arrange(next) {
		const team = zone("team-poke-list");
		const box = zone("box-poke-list");
		if (!team || !box) return;
		for (const mon of next.values()) {
			const icon = zone(mon.species + mon.set);
			if (!icon) continue;
			const leftTeam = FILL_TEAM_ROW && !mon.party && icon.parentNode === team;
			if (FILL_TEAM_ROW && mon.party) team.appendChild(icon);
			else if (mon.base && (leftTeam || !placed.has(icon))) megaArea().appendChild(icon);
			else if (leftTeam) box.appendChild(icon);
			if (mon.base) placed.add(icon);
		}
	}

	// Puts the selected Pokemon's HP and status on screen. Only what changed in the
	// game is touched, so you can still try other values yourself.
	function showCondition(before) {
		const player = page.jQuery && page.jQuery(".player").first();
		if (!player || !player.length) return;
		const panel = player.closest(".poke-info");
		const max = Number(panel.find(".max-hp").text());
		const now = condition.get(player.val());
		if (!now) {
			// The calculator carries damage over to the next Pokemon you pick, so
			// one without live data (boxed) starts at full HP again.
			if (!before) panel.find(".current-hp").val(max).keyup();
			return;
		}
		if (!before || before.hp !== now.hp || before.max !== now.max) {
			panel.find(".current-hp").val(now.hp >= now.max ? max : Math.min(now.hp, max)).keyup();
		}
		if (before ? before.status !== now.status : now.status !== "Healthy") {
			panel.find(".status").val(now.status).change();
		}
	}

	function apply(mons, force) {
		const next = addMegas(nameSets(mons.map(undoMega)));
		const sets = readSets();
		const unknown = [];
		const changed = new Set();
		const trashed = new Set();

		removeSets(Object.keys(owned).filter((id) => !next.has(id)).map((id) => owned[id]));

		// The calculator pops up an alert for a Pokemon it doesn't know. Count those instead.
		const realAlert = page.alert;
		let failed = false;
		page.alert = () => { failed = true; };
		try {
			for (const [id, mon] of next) {
				const before = owned[id];
				const present = Boolean(sets[mon.species] && sets[mon.species][mon.set]);
				// You trashed this one in the calculator, so leave it out, along with its mega.
				if (!force && before && !before.unknown && !present) {
					trashed.add(id);
					continue;
				}
				if (mon.base && trashed.has(mon.base)) {
					if (present) removeSets([mon]);
					continue;
				}
				if (!force && before && before.text === mon.text && present) continue;
				failed = false;
				// The importer reads up to 9 lines ahead, so pad to keep it inside this Pokemon.
				page.addSets(mon.text + "\n".repeat(12), mon.set);
				if (failed) {
					mon.unknown = true;
					unknown.push(mon.species);
				} else {
					changed.add(id);
				}
			}
		} finally {
			page.alert = realAlert;
		}

		arrange(next);
		owned = Object.fromEntries(next);
		localStorage.setItem(STORE, JSON.stringify(owned));

		const previous = condition;
		condition = new Map([...next].filter(([, mon]) => mon.live).map(([id, mon]) => [id, mon.live]));

		// Reload the Pokemon on screen, but only if it's one that just changed.
		if (page.jQuery) {
			const player = page.jQuery(".player").first();
			if (player.length && changed.has(player.val())) page.jQuery(".player").change();
			else if (player.length) showCondition(previous.get(player.val()));
		}

		const problem = unknown.length ? `, not in calc: ${unknown.join(", ")}` : "";
		const megas = [...next.values()].filter((mon) => mon.base && !mon.unknown).length;
		const normal = [...next.values()].filter((mon) => !mon.base && !mon.unknown).length;
		const plus = megas ? ` + ${megas} mega${megas > 1 ? "s" : ""}` : "";
		show(`mGBA sync: ${normal} Pokémon${plus}${problem}`, unknown.length ? "#96600a" : "#1b7a3d");
		badge.dataset.ok = badge.textContent;
		badge.dataset.color = badge.style.background;
	}

	function poll(force) {
		if (busy) return;
		busy = true;
		const finish = (fn) => () => { busy = false; fn(); };
		GM_xmlhttpRequest({
			method: "GET",
			url: `http://127.0.0.1:${PORT}/team?rev=${force ? "" : rev}`,
			timeout: 4000,
			onload: (res) => {
				busy = false;
				if (res.status === 204) {
					show(badge.dataset.ok, badge.dataset.color);
					return;
				}
				const data = res.status === 200 ? parse(res.responseText) : null;
				// An answer that isn't ours means some other program has the port.
				const ours = res.status === 503 || (res.status === 200 && res.responseText.startsWith("RBSYNC "));
				if (!ours) {
					show(`mGBA sync: another app is using port ${PORT}`, "#a02020");
					return;
				}
				// No Pokemon means the title screen, not that you released everything.
				if (!data || !data.mons.length) {
					waiting();
					return;
				}
				try {
					apply(data.mons, force);
					rev = data.rev;
				} catch (e) {
					console.error("[mGBA sync]", e);
					show("mGBA sync: import failed, see browser console", "#a02020");
				}
			},
			onerror: finish(waiting),
			ontimeout: finish(waiting),
			onabort: finish(waiting),
		});
	}

	if (typeof page.addSets !== "function") {
		show("mGBA sync: this page has no importer", "#a02020");
		return;
	}
	// Selecting a Pokemon resets it to full health, so fill in its condition after.
	if (page.jQuery) page.jQuery(".player").on("change.rbsync", () => showCondition());
	waiting();
	badge.addEventListener("click", () => poll(true));
	document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(false); });
	setInterval(() => poll(false), POLL_MS);
	poll(false);
})();
