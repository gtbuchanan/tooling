---
'@gtbuchanan/eslint-config': minor
---

Lint with eslint-plugin-unicorn v81

`unicorn/no-null` now also reports the `null` type, the recommended preset
gains `unicorn/prefer-string-coercion`, and `unicorn/prefer-default-parameters`
also flags a `?? fallback` after destructuring. Expect new warnings for each;
`--fix` rewrites most coercions and fallbacks, while a `null` type needs a hand
edit.
