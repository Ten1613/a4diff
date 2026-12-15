# A4Diff

English · [繁體中文](README.zh-TW.md)

**Live A4 print preview and visual diffs for HTML and CSS.**

![10-second A4Diff demo. Save the two-page invoice as a baseline, change break-before from page to auto, then use the blue overlay to see the appendix move onto page one.](docs/demo.gif)

Change a print stylesheet and immediately see which page moved. A4Diff renders your HTML or local development page as an A4 PDF in Chromium, then overlays it against the previous render or a baseline stored in your repo. Use it when editing invoices, reports, receipts, or any web page that needs to print cleanly.

## Quick start

Install **Node.js 22.13 or newer** and a recent version of **Chrome, Edge, or Chromium**.

```sh
git clone https://github.com/Ten1613/a4diff.git
cd a4diff
npm ci
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173).

## Try the two-page invoice

1. Open A4Diff and let the example render, or click **Load example** (`載入範例`).
2. Click **Save baseline** (`儲存基準`).
3. Change `break-before: page` to `break-before: auto` in the HTML editor. Watch the invoice go from two pages to one.
4. Click **Overlay** (`疊圖`). Blue marks content in the new render. Red marks content from the baseline that moved or disappeared.

## Use it with your app

- **HTML** — Paste self-contained HTML and CSS. Edits automatically regenerate the A4 preview.
- **Local URL** (`本機網址`) — Point A4Diff at a running development server, such as `http://localhost:5173/invoice`. With auto-render enabled, the preview refreshes about every four seconds while the workbench is in the foreground.
- **Download PDF** (`下載 PDF`) — Save the latest successful render as `print-a4.pdf`.

## Save a baseline in your repo

Click **Save baseline** (`儲存基準`) to write the current preview to `.a4diff/baseline.pdf` and use it for comparisons. A4Diff loads and pins that PDF whenever you open the workbench again. Saving a new version replaces the file.

The file goes in the project directory where A4Diff runs. Set `A4_PROJECT_DIR` to store it in a different repo. To share a baseline, commit `.a4diff/baseline.pdf` from that project using Git.

**Pin baseline** (`固定基準`) fixes the comparison version for the current tab. **Unpin** (`解除固定`) switches back to comparing recent renders in that tab. The saved PDF loads again the next time you open the workbench.

## Configuration

| Variable | Purpose |
| --- | --- |
| `A4_PORT` | Set the workbench port. The default is `4173`. |
| `CHROME_PATH` | Point A4Diff to a Chrome, Edge, or Chromium executable in a custom location. |
| `A4_PROJECT_DIR` | Set the directory for `.a4diff/baseline.pdf`. Defaults to the working directory at startup. |

## Current scope

- A4Diff runs on your machine and listens on `127.0.0.1`.
- The HTML editor renders inline markup, styles, and embedded images. Use **Local URL** for a page that needs JavaScript or separate assets.
- The overlay compares PDF pages by page number and shows pixel changes.
