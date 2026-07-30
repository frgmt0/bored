;; one-pass.b — the smallest useful Bored Assembly program:
;; one worker, one pass, straight to done.
;;
;;   bored lint examples/flows/one-pass.b
;;   bored file --title "fix the link" --flow-script examples/flows/one-pass.b

init    one-pass

implement:
  worker  pi effort=low
  brief   "do the thing, commit, done"
  onpass  done
  onfail  park

end
