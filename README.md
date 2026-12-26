# Weight trends

A weight tracker for several people that installs on an iPhone home screen and works offline.

Weights, notes and photos stay on the device: the log is kept in the browser's own storage, photos are read there and not kept, and the app sends nothing anywhere. This repository holds only the app's code. It contains no one's weights.

`index.html`, `sw.js` and `manifest.webmanifest` start the app, `phone.js` stores the log, `logic.js` does the sums, `app.js` is the screen and `reader.js` reads photos.

Photo reading uses [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache License 2.0). The typeface is [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) (SIL Open Font License 1.1). Licences are in `ocr/LICENSE.txt` and `font/LICENSE.txt`.
