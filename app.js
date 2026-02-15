const STORAGE_KEY = "ottPlaylistUrl";
const STORAGE_EPG_KEY = "ottEpgUrl";

const form = document.getElementById("playlistForm");
const urlInput = document.getElementById("playlistUrl");
const statusEl = document.getElementById("status");
const countEl = document.getElementById("count");
const groupList = document.getElementById("groupList");
const groupFilter = document.getElementById("groupFilter");
const searchInput = document.getElementById("search");
const clearBtn = document.getElementById("clearStorage");
const loadSampleBtn = document.getElementById("loadSample");
const sampleDialog = document.getElementById("sampleDialog");
const closeSampleBtn = document.getElementById("closeSample");
const epgForm = document.getElementById("epgForm");
const epgInput = document.getElementById("epgUrl");
const epgStatus = document.getElementById("epgStatus");
const epgCount = document.getElementById("epgCount");
const epgList = document.getElementById("epgList");
const epgChannel = document.getElementById("epgChannel");
const clearEpgBtn = document.getElementById("clearEpg");

const video = document.getElementById("video");
const videoOverlay = document.getElementById("videoOverlay");
const nowName = document.getElementById("nowName");
const nowGroup = document.getElementById("nowGroup");
const nowUrl = document.getElementById("nowUrl");

const groupTemplate = document.getElementById("groupTemplate");
const channelTemplate = document.getElementById("channelTemplate");

let playlistData = [];
let currentHls = null;
let epgIndex = null;
let currentChannel = null;

function saveUrl(url) {
    localStorage.setItem(STORAGE_KEY, url);
}

function loadUrl() {
    return localStorage.getItem(STORAGE_KEY) || "";
}

function saveEpgUrl(url) {
    localStorage.setItem(STORAGE_EPG_KEY, url);
}

function loadEpgUrl() {
    return localStorage.getItem(STORAGE_EPG_KEY) || "";
}

function setStatus(message, isError = false) {
    statusEl.textContent = message;
    statusEl.style.color = isError ? "#d92d20" : "#2f2f3c";
}

function setEpgStatus(message, isError = false) {
    epgStatus.textContent = message;
    epgStatus.style.color = isError ? "#d92d20" : "#2f2f3c";
}

function resetPlayer() {
    if (currentHls) {
        currentHls.destroy();
        currentHls = null;
    }
    video.pause();
    video.removeAttribute("src");
    video.load();
    currentChannel = null;
    nowName.textContent = "Belum dipilih";
    nowGroup.textContent = "-";
    nowUrl.textContent = "-";
    epgChannel.textContent = "-";
    epgList.innerHTML = "<p class=\"muted\">Belum ada channel dipilih.</p>";
    videoOverlay.classList.remove("hidden");
}

function parseAttributes(line) {
    const attrs = {};
    const attrRegex = /([A-Z0-9-]+)="([^"]*)"/gi;
    let match;
    while ((match = attrRegex.exec(line))) {
        attrs[match[1].toLowerCase()] = match[2];
    }
    return attrs;
}

function parseM3U(text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    const channels = [];
    let pending = null;

    for (const line of lines) {
        if (!line) continue;
        if (line.startsWith("#EXTINF")) {
            const attrs = parseAttributes(line);
            const commaIndex = line.lastIndexOf(",");
            const name = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : "Untitled";
            pending = {
                name: attrs["tvg-name"] || name,
                group: attrs["group-title"] || "Ungrouped",
                logo: attrs["tvg-logo"] || "",
                tvgId: attrs["tvg-id"] || "",
                tvgName: attrs["tvg-name"] || name,
            };
        } else if (!line.startsWith("#") && pending) {
            channels.push({
                ...pending,
                url: line,
            });
            pending = null;
        }
    }

    return channels;
}

function groupChannels(channels) {
    const grouped = new Map();
    channels.forEach((channel) => {
        const key = channel.group || "Ungrouped";
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(channel);
    });

    return Array.from(grouped.entries()).map(([group, items]) => ({
        group,
        items,
    }));
}

async function fetchText(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error("Request gagal");
    }
    return response.text();
}

async function fetchTextWithFallback(url) {
    try {
        const text = await fetchText(url);
        return { text, viaProxy: false };
    } catch (error) {
        const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
        const text = await fetchText(proxyUrl);
        return { text, viaProxy: true };
    }
}

function normalizeTimezone(offset) {
    if (!offset) return "";
    return `${offset.slice(0, 3)}:${offset.slice(3)}`;
}

function parseXmltvTime(value) {
    if (!value) return null;
    const match = value.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
    if (!match) return null;
    const [, year, month, day, hour, minute, second, tz] = match;
    const tzPart = tz ? normalizeTimezone(tz) : "";
    const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${tzPart}`;
    return new Date(iso);
}

function parseXmltv(text) {
    const parser = new DOMParser();
    const xml = parser.parseFromString(text, "application/xml");
    if (xml.querySelector("parsererror")) {
        throw new Error("XML tidak valid");
    }

    const channelNameMap = new Map();
    xml.querySelectorAll("channel").forEach((channelNode) => {
        const id = channelNode.getAttribute("id") || "";
        channelNode.querySelectorAll("display-name").forEach((nameNode) => {
            const name = nameNode.textContent.trim();
            if (name) {
                channelNameMap.set(name.toLowerCase(), id);
            }
        });
    });

    const programsById = new Map();
    xml.querySelectorAll("programme").forEach((programNode) => {
        const channelId = programNode.getAttribute("channel");
        if (!channelId) return;
        const start = parseXmltvTime(programNode.getAttribute("start"));
        const stop = parseXmltvTime(programNode.getAttribute("stop"));
        const titleNode = programNode.querySelector("title");
        const descNode = programNode.querySelector("desc");
        const title = titleNode ? titleNode.textContent.trim() : "Untitled";
        const desc = descNode ? descNode.textContent.trim() : "";
        if (!programsById.has(channelId)) {
            programsById.set(channelId, []);
        }
        programsById.get(channelId).push({ start, stop, title, desc });
    });

    programsById.forEach((items) => {
        items.sort((a, b) => (a.start || 0) - (b.start || 0));
    });

    return { programsById, channelNameMap };
}

function formatEpgTimeRange(program) {
    if (!program.start) return "";
    const formatter = new Intl.DateTimeFormat("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
    });
    const start = formatter.format(program.start);
    const end = program.stop ? formatter.format(program.stop) : "";
    return end ? `${start} - ${end}` : start;
}

function findProgramsForChannel(channel) {
    if (!epgIndex) return [];
    if (channel.tvgId && epgIndex.programsById.has(channel.tvgId)) {
        return epgIndex.programsById.get(channel.tvgId);
    }

    const nameCandidates = [channel.tvgName, channel.name].filter(Boolean);
    for (const name of nameCandidates) {
        const key = name.toLowerCase();
        const id = epgIndex.channelNameMap.get(key);
        if (id && epgIndex.programsById.has(id)) {
            return epgIndex.programsById.get(id);
        }
    }

    return [];
}

function renderEpgForChannel(channel) {
    epgChannel.textContent = channel.name || "-";
    if (!epgIndex) {
        epgList.innerHTML = "<p class=\"muted\">EPG belum dimuat.</p>";
        return;
    }

    const programs = findProgramsForChannel(channel);
    if (!programs.length) {
        epgList.innerHTML = "<p class=\"muted\">Tidak ada program untuk channel ini.</p>";
        return;
    }

    const now = new Date();
    const upcoming = programs.filter((item) => !item.stop || item.stop >= now);
    const displayItems = upcoming.slice(0, 5);

    epgList.innerHTML = "";
    displayItems.forEach((program) => {
        const item = document.createElement("div");
        item.className = "epg-item";

        const time = document.createElement("div");
        time.className = "epg-time";
        time.textContent = formatEpgTimeRange(program);

        const title = document.createElement("div");
        title.textContent = program.title;

        item.appendChild(time);
        item.appendChild(title);

        if (program.desc) {
            const desc = document.createElement("div");
            desc.className = "muted";
            desc.textContent = program.desc;
            item.appendChild(desc);
        }

        epgList.appendChild(item);
    });
}

function buildGroupFilter(groups) {
    groupFilter.innerHTML = "";
    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "Semua folder";
    groupFilter.appendChild(allOption);

    groups.forEach(({ group }) => {
        const option = document.createElement("option");
        option.value = group;
        option.textContent = group;
        groupFilter.appendChild(option);
    });
}

function buildGroupList(groups, filterText = "", groupValue = "all") {
    groupList.innerHTML = "";
    let totalChannels = 0;

    const normalizedFilter = filterText.toLowerCase();

    groups.forEach(({ group, items }) => {
        if (groupValue !== "all" && groupValue !== group) {
            return;
        }

        const filteredItems = items.filter((item) =>
            item.name.toLowerCase().includes(normalizedFilter)
        );

        if (filteredItems.length === 0) return;

        totalChannels += filteredItems.length;

        const groupNode = groupTemplate.content.cloneNode(true);
        const groupButton = groupNode.querySelector(".group-title");
        const channelsContainer = groupNode.querySelector(".channels");

        groupButton.textContent = `${group} (${filteredItems.length})`;
        groupButton.addEventListener("click", () => {
            channelsContainer.classList.toggle("collapsed");
        });

        filteredItems.forEach((channel) => {
            const channelNode = channelTemplate.content.cloneNode(true);
            const channelButton = channelNode.querySelector(".channel");
            const logo = channelNode.querySelector(".logo");
            const name = channelNode.querySelector(".channel-name");
            const url = channelNode.querySelector(".channel-url");

            logo.textContent = channel.name.slice(0, 2).toUpperCase();
            name.textContent = channel.name;
            url.textContent = channel.url;

            channelButton.addEventListener("click", () => {
                document.querySelectorAll(".channel").forEach((btn) => btn.classList.remove("active"));
                channelButton.classList.add("active");
                playChannel(channel);
            });

            channelsContainer.appendChild(channelNode);
        });

        groupList.appendChild(groupNode);
    });

    countEl.textContent = `${totalChannels} channel`;
}

function playChannel(channel) {
    resetPlayer();
    currentChannel = channel;
    nowName.textContent = channel.name;
    nowGroup.textContent = channel.group || "Ungrouped";
    nowUrl.textContent = channel.url;
    videoOverlay.classList.add("hidden");
    renderEpgForChannel(channel);

    if (Hls.isSupported() && channel.url.includes(".m3u8")) {
        currentHls = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
        });
        currentHls.loadSource(channel.url);
        currentHls.attachMedia(video);
        currentHls.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) {
                setStatus("Stream bermasalah. Coba pilih channel lain.", true);
            }
        });
    } else {
        video.src = channel.url;
    }
    video.play().catch(() => {
        setStatus("Klik play pada video jika autoplay diblokir.", false);
    });
}

async function loadPlaylist(url) {
    setStatus("Mengambil playlist...");
    resetPlayer();
    try {
        const result = await fetchTextWithFallback(url);
        const text = result.text;
        const channels = parseM3U(text);

        if (channels.length === 0) {
            setStatus("Playlist kosong atau format tidak dikenali.", true);
            playlistData = [];
            buildGroupList([]);
            return;
        }

        playlistData = groupChannels(channels);
        buildGroupFilter(playlistData);
        buildGroupList(playlistData, searchInput.value, groupFilter.value);
        setStatus(result.viaProxy ? "Playlist dimuat via proxy CORS." : "Playlist berhasil dimuat.");
        saveUrl(url);
    } catch (error) {
        setStatus(
            "Gagal memuat playlist. Pastikan link benar dan server mengizinkan CORS.",
            true
        );
    }
}

async function loadEpg(url) {
    setEpgStatus("Mengambil EPG...");
    epgList.innerHTML = "<p class=\"muted\">Memuat data EPG...</p>";
    epgCount.textContent = "0 program";
    try {
        const result = await fetchTextWithFallback(url);
        const parsed = parseXmltv(result.text);
        epgIndex = parsed;

        let totalPrograms = 0;
        epgIndex.programsById.forEach((items) => {
            totalPrograms += items.length;
        });
        epgCount.textContent = `${totalPrograms} program`;
        setEpgStatus(result.viaProxy ? "EPG dimuat via proxy CORS." : "EPG berhasil dimuat.");
        saveEpgUrl(url);

        if (currentChannel) {
            renderEpgForChannel(currentChannel);
        } else {
            epgList.innerHTML = "<p class=\"muted\">Pilih channel untuk melihat EPG.</p>";
        }
    } catch (error) {
        epgIndex = null;
        setEpgStatus("Gagal memuat EPG. Pastikan link benar dan server mengizinkan CORS.", true);
        epgList.innerHTML = "<p class=\"muted\">Tidak ada data EPG.</p>";
    }
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const url = urlInput.value.trim();
    if (!url) return;
    loadPlaylist(url);
});

epgForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const url = epgInput.value.trim();
    if (!url) return;
    loadEpg(url);
});

searchInput.addEventListener("input", () => {
    buildGroupList(playlistData, searchInput.value, groupFilter.value);
});

groupFilter.addEventListener("change", () => {
    buildGroupList(playlistData, searchInput.value, groupFilter.value);
});

clearBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    urlInput.value = "";
    setStatus("Link dihapus dari local storage.");
    playlistData = [];
    buildGroupList([]);
    resetPlayer();
});

clearEpgBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_EPG_KEY);
    epgInput.value = "";
    setEpgStatus("Link EPG dihapus dari local storage.");
    epgIndex = null;
    epgCount.textContent = "0 program";
    epgList.innerHTML = "<p class=\"muted\">Belum ada data EPG.</p>";
});

loadSampleBtn.addEventListener("click", () => {
    sampleDialog.showModal();
});

closeSampleBtn.addEventListener("click", () => {
    sampleDialog.close();
});

window.addEventListener("load", () => {
    const savedUrl = loadUrl();
    if (savedUrl) {
        urlInput.value = savedUrl;
        loadPlaylist(savedUrl);
    }
    const savedEpg = loadEpgUrl();
    if (savedEpg) {
        epgInput.value = savedEpg;
        loadEpg(savedEpg);
    }
});
