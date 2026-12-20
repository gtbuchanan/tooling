---
'@gtbuchanan/hk-config': minor
---

Bump the hk package imports to v2.18.0

`HkPackage.pkl` imports hk's `Config.pkl` and `Builtins.pkl` from a
version-pinned release URL, now v2.18.0.

Move your own `hk.pkl` `amends` URL to v2.18.0 in the same change. Pkl treats
the same class from two hk versions as unrelated types, so a config amending
one version while importing a preset built on another fails to evaluate.

hk 2.17 stops staging files a fixer creates when untracked stashing is off, and
hk 2.18 moves `Builtins.betterleaks` to betterleaks 2. The preset uses neither,
so they reach you only through steps of your own.
