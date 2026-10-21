# Live presentation of the end-user manual

Plays [the end-user manual](../../../../docs/end-user-manual/index.html) in a visible Chrome window, one manual step per slide, for trainees and clients. Each step shows a briefing (who, why, what we do now, what to watch), then runs the step in the app with highlighted fields and clicks, then shows the result and who takes the work next. When the work changes hands, a handover card appears and the next person logs in on screen.

```sh
tools/e2e/walks/manual-wadi-nour/stack.sh bootstrap          # once: base DB (migrations + p0 + tax/SS + staff entity scopes)
tools/e2e/walks/manual-wadi-nour/stack.sh present            # reset the DB, start the stack, open the show
tools/e2e/walks/manual-wadi-nour/stack.sh present --from=6.1 # run 1.1 … 5.3 unseen first, then present from 6.1
tools/e2e/walks/manual-wadi-nour/stack.sh present --check    # headless, no pauses: verifies the whole walk
tools/e2e/walks/manual-wadi-nour/stack.sh present --rehearse # headless, every card and part auto-advanced and printed
tools/e2e/walks/manual-wadi-nour/stack.sh stop
```

Each step is shown in parts: before every button, link, tab or row the walk clicks, it stops with that control ringed and a small card listing what was just entered («ما أدخلناه») and what we press next. Press → to click it. Step 6.2 shows the first daily sheet part by part; the other fifteen run straight through.

Keys in the browser window: **→ / Space / Enter / PageDown** next (presentation clickers work), **← / PageUp** previous result, **P** auto-play, **H** hide the card to see the screen, **R** retry a failed step, **Q** quit. If a step fails, an error card appears. You can finish the step by hand and press → to carry on.

Options: `--auto` starts in auto-play; `--slowmo=280` sets the pause between browser actions in ms.

Isolation: databases `tajwal_qa_manual_wadi_base` (built once) and `tajwal_qa_walk_manual_wadi_nour` (re-cloned on every show), API :3640, app :4813, run files in `.e2e-artifacts/walks/manual_wadi_nour/`. It never touches `tajwal_dev` or `tajwal_fresh`.

One deviation from the manual: step 4.4 leaves the contract open-ended instead of ending it on 01/10/2026. Anyone holding a client or site scope only sees people with a contract that is live today, so once September is in the past the project manager can no longer find the employee in step 5.1.

The presenter, per-click gates, runner, stack and base bootstrap now live in `../_presenter/`. This folder owns only the training content and its compatibility wrappers. The common entry is `tools/e2e/walks/present.sh manual-wadi-nour`. Override `WALK_API_PORT`, `WALK_APP_PORT`, `WALK_BASE_DB` and optionally `WALK_WORK_DB` for another isolated lane. Defaults remain API 3640 / app 4813.
