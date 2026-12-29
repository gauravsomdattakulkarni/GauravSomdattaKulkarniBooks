# Gaurav Somdatta Kulkarni Books

A responsive, light-mode author book catalog built with plain HTML, CSS and JavaScript. No npm installation, server, API key or database is required.

## Connect Google Sheets

1. Create a Google Sheet containing only information intended for public viewing.
2. In row 1 use these headings: `link`, `title`, `category`, `description`, `cover_url`, `format`, `price`.
3. Paste a valid bookstore URL in each row under `link`. All other columns are optional. A sheet with just links (with or without the header) is also supported.
4. Share the sheet as **Anyone with the link — Viewer**, or publish the book-list tab with **File > Share > Publish to web** and copy its published link. Never publish private data.
5. Open `config.js`, put that Google Sheet URL between the quotes in `sheetUrl`, save, and commit.
6. Add, edit or remove rows in Google Sheets. The site loads the latest sheet on opening, checks every 30 seconds while visible, refreshes when returning to the tab, and includes a Refresh button. Google can cache changes briefly.

Use plain, complete URLs for cover images and book links. The title, category, description, cover image, format and price come directly from the sheet. Numeric prices are displayed in INR; include a currency symbol for other currencies. If no title is supplied, the site extracts a title from a titled Amazon URL when available or displays a generic bookstore label. If no cover is supplied or its image cannot load, a placeholder is used. It does not scrape live Amazon metadata or prices.

## GitHub Pages

1. Upload all the files to the root of a public GitHub repository named `GauravSomdattaKulkarniBooks`.
2. In the repository, go to **Settings > Pages > Build and deployment**.
3. Choose **Deploy from a branch**, select **main** and **/ (root)**, then **Save**.
4. Open the GitHub Pages URL shown in Settings.

## Local preview

Run `python3 -m http.server 8000` inside this directory and visit `http://localhost:8000`.

The Google Sheet is the source of truth. If a refresh fails, the catalog uses the last successfully loaded collection in the visitor's browser and displays a retry notice. No hardcoded sample is shown while loading the live sheet.
