;; deploy.b — a deployment flow in Bored Assembly.
;;
;; agents in the first round: two workers fan out on isolated branches,
;; an all-merge join lands their diffs on one line, a review gate checks
;; the joined diff against the ticket's criteria, and a human signs off.
;;
;;   run-of-show asm  examples/flows/deploy.b     ;; compile to the JSON spec
;;   run-of-show lint examples/flows/deploy.b     ;; assemble + lint
;;   run-of-show file --title "ship prefs" --flow-script examples/flows/deploy.b

init    deploy
entry   split
depends on #1                       ;; filed with the ticket as cross-task needs

budget  usd 40                      ;; hard ceilings for the whole run
budget  wall 7200
budget  seats 4

supervise lease 120                 ;; alarm thresholds — floors still apply,
supervise strikes 3                 ;; "alarms off" is not representable

;; ── casting ─────────────────────────────────────────────
cast    builder  = pi     effort=high
cast    reviewer = claude model=claude-sonnet-5 effort=high

;; ── the show ────────────────────────────────────────────
split:
  fanout  into=land                 ;; writers isolate: one worktree per arm
  arm     builder "own the backend half of the deploy"
  arm     builder "own the frontend half of the deploy"

land:
  join    all-merge
  onpass  review
  onfail  park

review:
  gate    reviewer rubric="criteria-vs-diff on the joined diff"
  onpass  signoff
  onfail  split                     ;; bounded rework — visit caps fence the loop
  maxfails 2

signoff:
  gate    human                     ;; parked, zero tokens, until a human decides
  onpass  done
  onfail  park

end
