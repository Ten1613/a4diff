# A4Diff

[English](README.md) · 繁體中文

**HTML 和 CSS 的 A4 即時列印預覽與版面比對。**

![10 秒 A4Diff 示範。儲存兩頁發票作為基準，把 break-before 從 page 改成 auto，再看疊圖的藍色標示，確認附錄移到第一頁。](docs/demo.gif)

修改列印樣式後，立刻看出哪一頁跑版。A4Diff 用 Chromium 把 HTML 或本機開發網頁印成 A4 PDF，再和上一版或 repo 裡儲存的基準疊圖。適合調整發票、報表、收據和其他需要列印的網頁。

## 快速開始

需要 **Node.js 22.13 以上**，以及近期版本的 **Chrome、Edge 或 Chromium**。

```sh
git clone https://github.com/Ten1613/a4diff.git
cd a4diff
npm ci
npm start
```

開啟 [http://127.0.0.1:4173](http://127.0.0.1:4173)。

## 試印兩頁發票

1. 開啟工作台，或按「載入範例」。
2. 按「儲存基準」。
3. 在 HTML 編輯器把 `break-before: page` 改為 `break-before: auto`，發票會從兩頁變成一頁。
4. 按「疊圖」。藍色是新版的變動，紅色標出基準版原先有、後來移走或消失的內容。

## 用在自己的專案

- **HTML**：貼上自包含的 HTML 和 CSS，編輯時會自動重繪 A4 預覽。
- **本機網址**：輸入正在執行的開發網址，例如 `http://localhost:5173/invoice`。工作台在前景且開啟自動重繪時，約每四秒更新一次。
- **下載 PDF**：將最近一次成功產出的預覽存為 `print-a4.pdf`。

## 把基準存進 repo

按「儲存基準」會將目前的 PDF 寫入 `.a4diff/baseline.pdf`，並設為固定基準。下次開啟工作台時，A4Diff 會自動載入這份 PDF。再次儲存會覆寫這個檔案。

檔案預設存在 A4Diff 啟動時的工作目錄。如果要存到另一個 repo，請設定 `A4_PROJECT_DIR`。要和團隊共用基準，請將該專案的 `.a4diff/baseline.pdf` 加入 Git 提交。

「固定基準」只在目前分頁固定比對版本。「解除固定」可以切回比對最近一次的預覽。重新開啟工作台時，儲存的 PDF 會再次載入。

## 設定

| 環境變數 | 用途 |
| --- | --- |
| `A4_PORT` | 工作台的連接埠，預設為 `4173`。 |
| `CHROME_PATH` | 自訂 Chrome、Edge 或 Chromium 執行檔路徑。 |
| `A4_PROJECT_DIR` | 設定 `.a4diff/baseline.pdf` 的專案目錄，預設為啟動時的工作目錄。 |

## 目前支援範圍

- A4Diff 在本機執行，監聽 `127.0.0.1`。
- HTML 編輯器支援內嵌樣式與圖片。需要 JavaScript 或獨立資源時，請使用「本機網址」。
- 疊圖依照 PDF 頁碼比較，並標出像素差異。
