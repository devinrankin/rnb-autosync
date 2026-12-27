# Run & Bun Auto-Sync

Automatically syncs box and party data in Run & Bun on mGBA with a Showdown damage calculator ([default](https://rnbcalc.sylmar.dev)).

## Requirements

- [mGBA](https://mgba.io) 0.10 or newer
- The [Tampermonkey](https://www.tampermonkey.net) browser extension

## Web setup

1. Download `rnb-autosync.lua` from this repo.
2. In Tampermonkey, create a new script, paste in the contents of `rnb-autosync.user.js` (or drag and drop) and save.
3. To avoid duplicates, ensure the box is empty by clicking **Remove Pokémon from all boxes** in the calculator.

## mGBA setup

1. Start the game in mGBA.
2. Open **Tools > Scripting**, then use **File > Load script** to load `rnb-autosync.lua`.
3. Open a calculator, by default [this one](https://rnbcalc.sylmar.dev) is used (see [here](https://github.com/devinrankin/rnb-autosync/blob/main/README.md#using-a-different-calculator) for how to change calculator). The badge in the bottom-right corner shows the sync status.

## Features

- Automatically imports party and PC Pokémon
- Automatically detects and imports mega evolutions
- Updates levels, evolutions, moves, and items as they change in-game
- Trashed Pokémon are ignored by auto-sync. Clicking the badge in the bottom-right will reset this

## Limitations

- Megas are shown even if the stone hasn't been acquired.
- The export scripts only read the first 120 PC slots.

## Settings

Edit these near the top of `rnb-autosync.user.js`:

| Setting | Options |
| --- | --- |
| `MEGAS` | `"all"` (default), `"held"` (only Pokémon holding their stone) or `"off"` |
| `FILL_TEAM_ROW` | `true` (default) or `false` to leave the Team row alone |

## Using a different calculator

To use a different calculator, create another `@match` or edit the existing one at the top of the `rnb-autosync.user.js`.

## Troubleshooting

- **Badge says "waiting for the game":** check that both Lua scripts are loaded and the game is past the title screen. Look for `[sync]` messages in mGBA's scripting window.
- **Port already in use:** close any other mGBA running the script, or change `PORT` in *both* files to the same new number.

## Credits

[Sylmar's RnB Showdown Calculator](https://github.com/SylmarDev/syl-rnb-calc)
