# Everyday with A

A private journal and countdown app for iPad. It runs from the Home Screen and works without internet.

These files are the app only. Entries, photos and attachments are encrypted and kept on the device, and are never sent anywhere.

- After changing any file, raise `VERSION` in `sw.js` so installed copies pick up the update.
- Keep the web address the same. The journal and Face ID or Touch ID belong to the address the app was installed from.

`vendor/` holds jsPDF (MIT) and PDF.js (Apache 2.0). `fonts/` holds Bricolage Grotesque (SIL Open Font License).

Icons: give the files a new name when the picture changes. `icon-180`, `journal-180` and `heart-a-180` are earlier names, kept with the current picture so a saved copy of an old page never brings back an old icon.
