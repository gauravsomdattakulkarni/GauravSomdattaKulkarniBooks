(function () {
    "use strict";

    const config = typeof window === "undefined" ? {} : window.BOOK_CATALOG || {};
    const headerNames = {
        link: ["link", "links", "url", "urls", "book link", "book links", "book url", "amazon link", "amazon url", "purchase link", "buy link", "buy url", "store link", "product link"],
        title: ["title", "book title", "book name", "name"],
        category: ["category", "genre", "subject"],
        description: ["description", "details", "summary"],
        cover_url: ["cover url", "cover", "image url", "image", "book cover", "book cover url", "cover image", "cover image url", "image link"],
        format: ["format", "edition", "type"],
        price: ["price", "cost", "mrp"]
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
            price: String(book.price ?? "").trim(),
            store: getStore(link)
        };
    }

    function displayPrice(price, currency = config.currency || "INR") {
        const value = String(price ?? "").trim();
        if (!/^\d+(?:\.\d+)?$/.test(value)) return value;
        const amount = Number(value);
        if (!Number.isFinite(amount)) return value;
        try {
            return new Intl.NumberFormat("en-IN", {
                style: "currency",
                currency,
                minimumFractionDigits: 0,
                maximumFractionDigits: 2
            }).format(amount);
        } catch {
            return value;
        }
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
            if (!hasHeader && !safeUrl(entry.link)) entry.link = row.find(cell => safeUrl(cell));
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
        endpoint.searchParams.set("headers", "1");
        endpoint.searchParams.set("tq", "select *");
        return { url: endpoint.href, type: "gviz" };
    }

    function googleRows(payload) {
        if (payload.status === "error" || !payload.table) throw new Error("Google Sheet is not publicly readable.");
        const labels = (payload.table.cols || []).map(column => String(column.label || "").trim());
        const rows = (payload.table.rows || []).map(row => (row.c || []).map(cell => {
            if (!cell) return "";
            return typeof cell.v === "string" ? cell.v : String(cell.f ?? cell.v ?? "");
        })).filter(row => row.some(cell => String(cell).trim()));
        if (labels.some(Boolean)) rows.unshift(labels);
        return rows;
    }

    function loadGoogleVisualization(url) {
        return new Promise((resolve, reject) => {
            const callback = "_bookSheet_" + Date.now() + "_" + Math.random().toString(36).slice(2);
            const script = document.createElement("script");
            const endpoint = new URL(url);
            endpoint.searchParams.set("tqx", "out:json;responseHandler:" + callback);
            endpoint.searchParams.set("_", String(Date.now()));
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
        const csvUrl = new URL(endpoint.url);
        csvUrl.searchParams.set("_", String(Date.now()));
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const response = await fetch(csvUrl.href, { cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("Google Sheets returned " + response.status);
            const text = await response.text();
            if (/^\s*<!doctype html|^\s*<html/i.test(text)) throw new Error("Google Sheet is not published.");
            return rowsToBooks(parseCSV(text));
        } finally {
            clearTimeout(timeout);
        }
    }

    if (typeof module !== "undefined" && module.exports) {
        module.exports = { parseCSV, rowsToBooks, normalizeBook, sheetEndpoint, googleRows, displayPrice };
        return;
    }

    const grid = document.getElementById("book-grid");
    const search = document.getElementById("search");
    const filters = document.getElementById("filters");
    const count = document.getElementById("count");
    const status = document.getElementById("catalog-status");
    const template = document.getElementById("book-template");
    const refreshButton = document.getElementById("refresh-books");
    const lastSynced = document.getElementById("last-synced");
    const cacheKey = "gsk-books-v3:" + String(config.sheetUrl || "");
    let books = [];
    let category = "All books";
    let loading = false;
    let hasLoaded = false;
    let lastRefresh = 0;

    function readCache() {
        try {
            const cache = JSON.parse(localStorage.getItem(cacheKey) || "null");
            if (!cache || !Array.isArray(cache.books)) return null;
            return { books: cache.books.map(normalizeBook).filter(Boolean), timestamp: Number(cache.timestamp) || 0 };
        } catch {
            return null;
        }
    }

    function saveCache(data) {
        try {
            localStorage.setItem(cacheKey, JSON.stringify({ books: data, timestamp: Date.now() }));
        } catch {}
    }

    function showSynced(timestamp, prefix) {
        lastSynced.textContent = timestamp ? prefix + new Date(timestamp).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";
    }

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
        count.textContent = !hasLoaded && loading ? "Loading books…" : filtered.length + (filtered.length === 1 ? " book" : " books") + (filtered.length !== books.length ? " found" : " in the collection");
        grid.replaceChildren();
        if (!filtered.length) {
            const empty = document.createElement("div");
            empty.className = "empty";
            empty.textContent = !hasLoaded && loading ? "Loading the latest book collection…" : query || category !== "All books" ? "No books match your search." : "New books will appear here when they are added to the collection.";
            grid.append(empty);
            return;
        }
        filtered.forEach((book, index) => {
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
                image.loading = index < 8 ? "eager" : "lazy";
                image.referrerPolicy = "no-referrer";
                image.className = "book-cover-image is-loading";
                image.onload = () => { placeholder.hidden = true; image.classList.remove("is-loading"); };
                image.onerror = () => image.remove();
                stage.append(image);
                image.src = book.cover_url;
            }
            card.querySelector(".category").textContent = book.category;
            card.querySelector("h3").textContent = book.title;
            const description = card.querySelector(".book-description");
            description.textContent = book.description;
            description.hidden = !book.description;
            card.querySelector(".book-format").textContent = book.format;
            card.querySelector(".book-price").textContent = displayPrice(book.price);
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
        lastRefresh = Date.now();
        refreshButton.disabled = true;
        refreshButton.textContent = "Refreshing…";
        grid.setAttribute("aria-busy", "true");
        if (!hasLoaded) renderBooks();
        try {
            const updated = await fetchBooks(config.sheetUrl);
            const changed = !hasLoaded || JSON.stringify(updated) !== JSON.stringify(books);
            books = updated;
            hasLoaded = true;
            saveCache(updated);
            showStatus("");
            showSynced(Date.now(), "Updated at ");
            if (changed) {
                renderFilters();
                renderBooks();
            }
        } catch (error) {
            if (!hasLoaded) {
                const cache = readCache();
                if (cache) {
                    books = cache.books;
                    hasLoaded = true;
                    renderFilters();
                    showSynced(cache.timestamp, "Last saved at ");
                }
                loading = false;
                renderBooks();
            }
            showStatus(hasLoaded ? "Live refresh failed. Showing the last saved collection. Select Refresh to retry." : "Unable to load books from Google Sheets. Select Refresh to try again.");
            console.warn("Book catalog:", error.message);
        } finally {
            loading = false;
            refreshButton.disabled = false;
            refreshButton.textContent = "Refresh";
            grid.setAttribute("aria-busy", "false");
        }
    }

    document.getElementById("year").textContent = new Date().getFullYear();
    search.addEventListener("input", renderBooks);
    refreshButton.addEventListener("click", refresh);
    renderFilters();
    if (config.sheetUrl) {
        const interval = Math.max(15, Number(config.refreshSeconds) || 30) * 1000;
        refresh();
        setInterval(() => {
            if (!document.hidden) refresh();
        }, interval);
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden && Date.now() - lastRefresh > 5000) refresh();
        });
        window.addEventListener("focus", () => {
            if (Date.now() - lastRefresh > 5000) refresh();
        });
    } else {
        renderBooks();
        showStatus("The live book catalog is not configured.");
        refreshButton.disabled = true;
    }
})();
