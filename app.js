(function () {
    "use strict";

    const config = window.BOOK_CATALOG || {};
    const headerNames = {
        link: ["link", "url", "book link", "book url", "amazon link", "purchase link", "buy link", "store link", "product link"],
        title: ["title", "book title", "book name", "name"],
        category: ["category", "genre", "subject"],
        description: ["description", "details", "summary"],
        cover_url: ["cover url", "cover", "image url", "image", "book cover", "cover image", "cover image url"],
        format: ["format", "edition", "type"],
        price: ["price", "cost"]
    };

    function safeUrl(value) {
        try {
            const url = new URL(String(value || "").trim());
            return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
        } catch {
            return "";
        }
    }

    function parseCSV(text) {
        const rows = [];
        let row = [], field = "", quoted = false;
        const source = String(text).replace(/^\uFEFF/, "");
        for (let i = 0; i < source.length; i++) {
            const char = source[i];
            if (char === '"' && (quoted || field === "")) {
                if (quoted && source[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    quoted = !quoted;
                }
            } else if (char === "," && !quoted) {
                row.push(field);
                field = "";
            } else if ((char === "\n" || char === "\r") && !quoted) {
                if (char === "\r" && source[i + 1] === "\n") i++;
                row.push(field);
                rows.push(row);
                row = [];
                field = "";
            } else {
                field += char;
            }
        }
        if (field || row.length) rows.push([...row, field]);
        return rows.filter(r => r.some(cell => String(cell).trim()));
    }

    function normalizeHeader(value) {
        return String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    }

    function getStore(link) {
        const host = new URL(link).hostname.toLowerCase().replace(/^www\./, "");
        if (/^amazon\./.test(host) || host === "amzn.to") return "Amazon";
        if (host.endsWith("flipkart.com")) return "Flipkart";
        if (host === "play.google.com" || host === "books.google.com") return "Google Books";
        if (host.endsWith("instamojo.com")) return "Instamojo";
        return "Bookstore";
    }

    function guessTitle(link) {
        const url = new URL(link);
        if (getStore(link) === "Amazon") {
            const product = url.pathname.match(/^\/([^/]+)\/(?:dp|gp\/product)\//);
            if (product) {
                try {
                    return decodeURIComponent(product[1]).replace(/[-_]+/g, " ");
                } catch {}
            }
        }
        return "Book on " + getStore(link);
    }

    function normalizeBook(book) {
        const link = safeUrl(book.link);
        if (!link) return null;
        return {
            link,
            title: String(book.title || "").trim() || guessTitle(link),
            category: String(book.category || "").trim() || "Books",
            description: String(book.description || "").trim(),
            cover_url: safeUrl(book.cover_url),
            format: String(book.format || "").trim(),
            price: String(book.price || "").trim(),
            store: getStore(link)
        };
    }

    function rowsToBooks(rows) {
        if (!rows.length) return [];
        const headers = rows[0].map(normalizeHeader);
        const columns = {};
        Object.keys(headerNames).forEach(key => {
            columns[key] = headers.findIndex(header => headerNames[key].includes(header));
        });
        const hasHeader = columns.link !== -1;
        const hasMetadataHeader = Object.keys(columns).some(key => columns[key] !== -1);
        const data = hasHeader || hasMetadataHeader ? rows.slice(1) : rows;
        const seen = new Set();
        return data.map(row => {
            const entry = {};
            Object.keys(columns).forEach(key => {
                if (columns[key] !== -1) entry[key] = row[columns[key]];
            });
            if (!safeUrl(entry.link)) entry.link = row.find(cell => safeUrl(cell));
            if (!hasHeader && !hasMetadataHeader && row.length > 1) {
                entry.title = row.find(cell => String(cell).trim() && !safeUrl(cell));
            }
            return normalizeBook(entry);
        }).filter(book => {
            if (!book || seen.has(book.link)) return false;
            seen.add(book.link);
            return true;
        });
    }

    function sheetEndpoint(value) {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.hostname !== "docs.google.com") throw new Error("Use a Google Sheets URL.");
        const parts = url.pathname.match(/^\/spreadsheets\/d\/(e\/)?([^/]+)/);
        if (!parts) throw new Error("Invalid Google Sheets URL.");
        const hash = new URLSearchParams(url.hash.slice(1));
        const gid = url.searchParams.get("gid") || hash.get("gid") || "0";
        if (parts[1] || url.searchParams.get("output") === "csv") {
            const endpoint = new URL("https://docs.google.com/spreadsheets/d/" + (parts[1] || "") + parts[2] + "/pub");
            endpoint.searchParams.set("gid", gid);
            endpoint.searchParams.set("single", "true");
            endpoint.searchParams.set("output", "csv");
            return { url: endpoint.href, type: "csv" };
        }
        const endpoint = new URL("https://docs.google.com/spreadsheets/d/" + parts[2] + "/gviz/tq");
        endpoint.searchParams.set("gid", gid);
        endpoint.searchParams.set("headers", "0");
        endpoint.searchParams.set("tq", "select *");
        return { url: endpoint.href, type: "gviz" };
    }

    function googleRows(payload) {
        if (payload.status === "error" || !payload.table) throw new Error("Google Sheet is not publicly readable.");
        return (payload.table.rows || []).map(row => (row.c || []).map(cell => cell ? String(cell.f ?? cell.v ?? "") : ""));
    }

    function loadGoogleVisualization(url) {
        return new Promise((resolve, reject) => {
            const callback = "_bookSheet_" + Date.now() + "_" + Math.random().toString(36).slice(2);
            const script = document.createElement("script");
            const endpoint = new URL(url);
            endpoint.searchParams.set("tqx", "out:json;responseHandler:" + callback);
            let timer;
            function cleanup() {
                clearTimeout(timer);
                delete window[callback];
                script.remove();
            }
            window[callback] = payload => {
                cleanup();
                try { resolve(googleRows(payload)); } catch (error) { reject(error); }
            };
            script.onerror = () => { cleanup(); reject(new Error("Google Sheets could not be loaded.")); };
            timer = setTimeout(() => { cleanup(); reject(new Error("Google Sheets request timed out.")); }, 12000);
            script.src = endpoint.href;
            document.head.appendChild(script);
        });
    }

    async function fetchBooks(url) {
        const endpoint = sheetEndpoint(url);
        if (endpoint.type === "gviz") return rowsToBooks(await loadGoogleVisualization(endpoint.url));
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const response = await fetch(endpoint.url, { cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("Google Sheets returned " + response.status);
            const text = await response.text();
            if (/^\s*<!doctype html|^\s*<html/i.test(text)) throw new Error("Google Sheet is not published.");
            return rowsToBooks(parseCSV(text));
        } finally {
            clearTimeout(timeout);
        }
    }

    if (typeof module !== "undefined" && module.exports) {
        module.exports = { parseCSV, rowsToBooks, normalizeBook, sheetEndpoint, googleRows };
        return;
    }

    const grid = document.getElementById("book-grid");
    const search = document.getElementById("search");
    const filters = document.getElementById("filters");
    const count = document.getElementById("count");
    const status = document.getElementById("catalog-status");
    const template = document.getElementById("book-template");
    let books = (config.fallbackBooks || []).map(normalizeBook).filter(Boolean);
    let category = "All books";
    let loading = false;

    function showStatus(message) {
        status.textContent = message;
        status.hidden = !message;
    }

    function renderFilters() {
        const categories = ["All books", ...new Set(books.map(book => book.category))];
        if (!categories.includes(category)) category = "All books";
        filters.replaceChildren();
        categories.forEach(name => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = name;
            button.setAttribute("aria-pressed", String(name === category));
            button.addEventListener("click", () => {
                category = name;
                renderFilters();
                renderBooks();
            });
            filters.append(button);
        });
    }

    function renderBooks() {
        const query = search.value.trim().toLowerCase();
        const filtered = books.filter(book => (category === "All books" || book.category === category) && [book.title, book.category, book.description, book.store, book.format].join(" ").toLowerCase().includes(query));
        count.textContent = filtered.length + (filtered.length === 1 ? " book" : " books") + (filtered.length !== books.length ? " found" : " in the collection");
        grid.replaceChildren();
        if (!filtered.length) {
            const empty = document.createElement("div");
            empty.className = "empty";
            empty.textContent = query || category !== "All books" ? "No books match your search." : "New books will appear here when they are added to the collection.";
            grid.append(empty);
            return;
        }
        filtered.forEach(book => {
            const card = template.content.cloneNode(true);
            const coverLink = card.querySelector(".cover-link");
            coverLink.href = book.link;
            coverLink.setAttribute("aria-label", "View " + book.title);
            card.querySelector(".cover-title").textContent = book.title;
            const stage = card.querySelector(".cover-stage");
            const placeholder = card.querySelector(".cover-placeholder");
            if (book.cover_url) {
                const image = document.createElement("img");
                image.alt = book.title + " book cover";
                image.loading = "lazy";
                image.referrerPolicy = "no-referrer";
                image.onload = () => { placeholder.hidden = true; image.hidden = false; };
                image.onerror = () => image.remove();
                image.hidden = true;
                stage.append(image);
                image.src = book.cover_url;
            }
            card.querySelector(".category").textContent = book.category;
            card.querySelector("h3").textContent = book.title;
            const description = card.querySelector(".book-description");
            description.textContent = book.description;
            description.hidden = !book.description;
            card.querySelector(".book-format").textContent = book.format;
            card.querySelector(".book-price").textContent = book.price;
            const purchase = card.querySelector(".store-link");
            purchase.href = book.link;
            purchase.textContent = "View on " + book.store;
            purchase.setAttribute("aria-label", "View " + book.title + " on " + book.store);
            grid.append(card);
        });
    }

    async function refresh() {
        if (!config.sheetUrl || loading) return;
        loading = true;
        try {
            const updated = await fetchBooks(config.sheetUrl);
            books = updated;
            showStatus("");
            renderFilters();
            renderBooks();
        } catch (error) {
            showStatus("The live catalog is temporarily unavailable. Showing the last available collection. Please try again later.");
            console.warn("Book catalog:", error.message);
        } finally {
            loading = false;
        }
    }

    document.getElementById("year").textContent = new Date().getFullYear();
    search.addEventListener("input", renderBooks);
    renderFilters();
    renderBooks();
    refresh();
    if (config.sheetUrl) setInterval(refresh, Math.max(60, Number(config.refreshSeconds) || 300) * 1000);
})();
