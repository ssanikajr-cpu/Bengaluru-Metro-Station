(() => {
  "use strict";

  const data = window.METRO_DATA;
  const elements = {
    searchForm: document.querySelector("#station-search-form"),
    searchInput: document.querySelector("#station-search"),
    suggestions: document.querySelector("#station-suggestions"),
    stationFilter: document.querySelector("#station-filter"),
    stationGrid: document.querySelector("#station-grid"),
    stationListCaption: document.querySelector("#station-list-caption"),
    detailSection: document.querySelector("#station-detail"),
    nearbyIntro: document.querySelector("#nearby-intro"),
    placesHeading: document.querySelector("#places-heading"),
    placesCount: document.querySelector("#places-count"),
    placesList: document.querySelector("#places-list"),
    mapStatus: document.querySelector("#map-status"),
    refreshPlaces: document.querySelector("#refresh-places")
  };

  const placeTypes = {
    tourism: { label: "Attraction", icon: "✦", color: "#7958bd", tint: "#f2eef9" },
    shopping: { label: "Shopping", icon: "▣", color: "#c27a34", tint: "#fbf1e7" },
    hospital: { label: "Hospital", icon: "+", color: "#d3555d", tint: "#fbeded" },
    restaurant: { label: "Restaurant", icon: "⌂", color: "#d18039", tint: "#fbf2e8" },
    hotel: { label: "Hotel", icon: "⌑", color: "#3980a3", tint: "#eaf3f7" },
    railway: { label: "Railway", icon: "▰", color: "#526b9d", tint: "#edf0f7" },
    bus: { label: "Bus station", icon: "▣", color: "#278e78", tint: "#eaf5f1" },
    park: { label: "Park / garden", icon: "❋", color: "#4b9461", tint: "#edf6ed" }
  };

  const state = {
    stations: [],
    selectedStation: null,
    coordinates: null,
    places: [],
    category: "all",
    line: "all",
    map: null,
    markerLayer: null,
    stationMarker: null,
    requestId: 0,
    coordinateCache: new Map(),
    placesCache: new Map(),
    geocodeQueue: Promise.resolve(),
    placesQueue: Promise.resolve(),
    lastGeocodeRequest: 0,
    lastPlacesRequest: 0,
    pendingSearchIndex: -1
  };

  const normalize = (value) => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const escapeHtml = (value) => String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);

  const isInterchange = (station) => station.lines.length > 1;
  const shortName = (station) => station.name === data.interchangeStation
    ? "Majestic"
    : station.name;
  const lineLabel = (station) => station.lines.map((line) => line.name).join(" & ");
  const stationKey = (name) => normalize(name);

  function buildStations() {
    const byName = new Map();
    data.lines.forEach((line) => {
      line.stations.forEach(([name, aliases], index) => {
        const key = stationKey(name);
        let station = byName.get(key);
        if (!station) {
          station = { name, aliases: [], lines: [], neighbors: [] };
          byName.set(key, station);
        }
        station.lines.push(line);
        station.aliases.push(...aliases);
        station.neighbors.push({
          line,
          previous: line.stations[index - 1] ? line.stations[index - 1][0] : null,
          next: line.stations[index + 1] ? line.stations[index + 1][0] : null
        });
      });
    });
    state.stations = Array.from(byName.values());
    data.lines.forEach((line) => {
      const count = line.stations.length;
      document.querySelector(`#${line.id}-count`).textContent = `${count} stations`;
      document.querySelector(`#${line.id}-line-count`).textContent = count;
    });
    document.querySelector("#station-count").textContent = state.stations.length;
    document.querySelector("#all-line-count").textContent = state.stations.length;
  }

  function matchingStations(query) {
    const needle = normalize(query);
    if (!needle) return [];
    return state.stations.filter((station) => {
      const candidates = [station.name, shortName(station), ...station.aliases];
      return candidates.some((candidate) => normalize(candidate).includes(needle));
    });
  }

  function renderSuggestions() {
    const matches = matchingStations(elements.searchInput.value).slice(0, 7);
    elements.suggestions.replaceChildren();
    if (!elements.searchInput.value.trim()) {
      closeSuggestions();
      return;
    }

    if (!matches.length) {
      const item = document.createElement("li");
      item.className = "suggestion-option";
      item.setAttribute("role", "option");
      item.setAttribute("aria-disabled", "true");
      item.textContent = "No matching station found";
      elements.suggestions.append(item);
    } else {
      matches.forEach((station) => {
        const item = document.createElement("li");
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", "false");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "suggestion-option";
        button.dataset.stationName = station.name;
        const dot = document.createElement("span");
        dot.className = "suggestion-dot";
        dot.style.backgroundColor = station.lines[0].color;
        const name = document.createElement("span");
        name.className = "suggestion-name";
        name.textContent = shortName(station);
        const line = document.createElement("span");
        line.className = "suggestion-line";
        line.textContent = lineLabel(station);
        button.append(dot, name, line);
        item.append(button);
        elements.suggestions.append(item);
      });
    }
    elements.suggestions.hidden = false;
    elements.searchInput.setAttribute("aria-expanded", "true");
    state.pendingSearchIndex = -1;
  }

  function closeSuggestions() {
    elements.suggestions.hidden = true;
    elements.searchInput.setAttribute("aria-expanded", "false");
    state.pendingSearchIndex = -1;
  }

  function renderStationCards() {
    const query = normalize(elements.stationFilter.value);
    const visibleStations = state.stations.filter((station) => {
      const matchesLine = state.line === "all" || station.lines.some((line) => line.id === state.line);
      const matchesQuery = !query || [station.name, shortName(station), ...station.aliases]
        .some((candidate) => normalize(candidate).includes(query));
      return matchesLine && matchesQuery;
    });

    elements.stationGrid.replaceChildren();
    elements.stationListCaption.textContent = `${visibleStations.length} matching station${visibleStations.length === 1 ? "" : "s"}`;
    if (!visibleStations.length) {
      const empty = document.createElement("div");
      empty.className = "no-results";
      empty.textContent = "No stations match your filters.";
      elements.stationGrid.append(empty);
      return;
    }

    visibleStations.forEach((station) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `station-card${state.selectedStation === station ? " selected" : ""}`;
      button.dataset.stationName = station.name;
      const color = station.lines.length > 1 ? "#7650c7" : station.lines[0].color;
      button.style.setProperty("--station-color", color);
      const marker = document.createElement("span");
      marker.className = "station-card-marker";
      const copy = document.createElement("span");
      copy.className = "station-card-copy";
      const name = document.createElement("span");
      name.className = "station-card-name";
      name.textContent = shortName(station);
      const meta = document.createElement("span");
      meta.className = "station-card-meta";
      meta.textContent = lineLabel(station);
      copy.append(name, meta);
      button.append(marker, copy);
      if (isInterchange(station)) {
        const badge = document.createElement("span");
        badge.className = "transfer-badge";
        badge.textContent = "⇄";
        badge.title = "Interchange station";
        button.append(badge);
      }
      elements.stationGrid.append(button);
    });
  }

  function displayNeighbor(neighborKey) {
    return state.selectedStation.neighbors
      .map((route) => `${route.line.name}: ${route[neighborKey] || "End of line"}`)
      .join(" · ");
  }

  function setText(selector, text) {
    document.querySelector(selector).textContent = text;
  }

  function populateStationDetails(station) {
    elements.detailSection.hidden = false;
    setText("#detail-name", station.name);
    setText("#detail-line-label", lineLabel(station));
    setText("#detail-line", lineLabel(station));
    setText("#detail-type", "Not verified by BMRCL");
    setText("#detail-location", "Looking up OpenStreetMap location…");
    setText("#detail-coordinates", "Looking up coordinates…");
    setText("#detail-previous", displayNeighbor("previous"));
    setText("#detail-next", displayNeighbor("next"));

    const interchange = document.querySelector("#detail-interchange");
    interchange.className = `interchange-detail${isInterchange(station) ? " is-interchange" : ""}`;
    interchange.replaceChildren();
    const symbol = document.createElement("span");
    symbol.textContent = isInterchange(station) ? "⇄" : "ⓘ";
    const message = document.createElement("span");
    message.textContent = isInterchange(station)
      ? `Interchange: transfer between the ${station.lines.map((line) => line.name).join(" and ")} at ${shortName(station)}.`
      : "No operational line interchange listed for this station. Station-specific details may change.";
    interchange.append(symbol, message);

    const facilities = document.querySelector("#detail-facilities");
    facilities.replaceChildren();
    const pills = document.createElement("div");
    pills.className = "facility-pills";
    ["Customer service counter", "Passenger information boards"].forEach((facility) => {
      const pill = document.createElement("span");
      pill.className = "facility-pill";
      pill.textContent = facility;
      pills.append(pill);
    });
    facilities.append(pills);

    elements.searchInput.value = shortName(station);
    renderStationCards();
  }

  function buildMap() {
    if (!window.L) {
      elements.mapStatus.textContent = "The map library could not load. Check your internet connection and reload.";
      return;
    }
    state.map = window.L.map(document.querySelector("#map"), { scrollWheelZoom: false }).setView([12.9716, 77.5946], 12);
    window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    }).addTo(state.map);
    state.markerLayer = window.L.layerGroup().addTo(state.map);
  }

  function makeMarkerIcon(category, isStationMarker) {
    const type = placeTypes[category] || placeTypes.tourism;
    return window.L.divIcon({
      className: "",
      html: `<span class="custom-map-marker${isStationMarker ? " station" : ""}" style="background:${isStationMarker ? "#202c46" : type.color}">${isStationMarker ? "M" : type.icon}</span>`,
      iconSize: isStationMarker ? [33, 33] : [27, 27],
      iconAnchor: isStationMarker ? [16, 16] : [13, 13],
      popupAnchor: [0, -13]
    });
  }

  function updateStationMarker(coordinates, station) {
    if (!state.map || !window.L) return;
    if (state.stationMarker) state.markerLayer.removeLayer(state.stationMarker);
    state.stationMarker = window.L.marker([coordinates.lat, coordinates.lon], {
      icon: makeMarkerIcon("tourism", true),
      title: station.name,
      alt: `${station.name} Metro station`
    }).bindPopup(`<strong>${escapeHtml(station.name)}</strong><span>Metro station · ${escapeHtml(lineLabel(station))}</span>`);
    state.stationMarker.addTo(state.markerLayer);
  }

  async function geocodeStation(station) {
    const key = stationKey(station.name);
    if (state.coordinateCache.has(key)) return state.coordinateCache.get(key);
    const lookup = state.geocodeQueue.then(async () => {
      if (state.coordinateCache.has(key)) return state.coordinateCache.get(key);
      const delay = Math.max(0, 1000 - (Date.now() - state.lastGeocodeRequest));
      if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
      state.lastGeocodeRequest = Date.now();
      const searchName = station.name === data.interchangeStation ? "Majestic" : station.name;
      const params = new URLSearchParams({
        format: "jsonv2",
        q: `${searchName}, Bengaluru, Karnataka, India`,
        limit: "5",
        addressdetails: "1",
        countrycodes: "in",
        viewbox: "77.25,13.25,77.95,12.65",
        bounded: "1"
      });
      let results = [];
      try {
        const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
          headers: { "Accept-Language": "en" }
        });
        if (response.ok) results = await response.json();
      } catch (error) {
        results = [];
      }
      if (!results.length) {
        try {
          const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(`${searchName}, Bengaluru, Karnataka, India`)}&lat=12.97&lon=77.59&limit=10`;
          const photonResponse = await fetch(photonUrl);
          if (photonResponse.ok) {
            const photon = await photonResponse.json();
            results = (photon.features || []).map((feature) => ({
              lat: String(feature.geometry.coordinates[1]),
              lon: String(feature.geometry.coordinates[0]),
              category: feature.properties.osm_key || "",
              type: feature.properties.osm_value || "",
              address: {
                suburb: feature.properties.locality || feature.properties.district,
                city: feature.properties.city
              },
              display_name: [feature.properties.name, feature.properties.locality, feature.properties.city].filter(Boolean).join(", ")
            }));
          }
        } catch (error) {
          results = [];
        }
      }
      const inBengaluru = results.filter((candidate) => {
        const lat = Number(candidate.lat);
        const lon = Number(candidate.lon);
        return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 12.65 && lat <= 13.25 && lon >= 77.25 && lon <= 77.95;
      });
      const result = inBengaluru.find((candidate) => candidate.category === "railway" && candidate.type === "station")
        || inBengaluru.find((candidate) => candidate.category === "railway")
        || inBengaluru[0];
      if (!result) throw new Error("OpenStreetMap could not find a location for this station.");
      const coordinates = {
        lat: Number(result.lat),
        lon: Number(result.lon),
        address: result.address || {},
        displayName: result.display_name || ""
      };
      state.coordinateCache.set(key, coordinates);
      return coordinates;
    });
    state.geocodeQueue = lookup.catch(() => {});
    return lookup;
  }

  function getPlaceCategory(tags) {
    if (["tourism", "shopping", "hospital", "restaurant", "hotel", "railway", "bus", "park"].includes(tags.fallback_category)) {
      return tags.fallback_category;
    }
    if (tags.amenity === "hospital" || tags.amenity === "clinic" || tags.healthcare === "hospital" || tags.healthcare === "clinic") return "hospital";
    if (tags.amenity === "bus_station" || (tags.bus === "yes" && tags.public_transport === "station")) return "bus";
    if ((tags.railway === "station" || tags.railway === "halt") && tags.station !== "subway") return "railway";
    if (["hotel", "guest_house", "motel", "hostel", "apartment"].includes(tags.tourism)) return "hotel";
    if (["restaurant", "cafe", "fast_food", "food_court", "pub", "bar"].includes(tags.amenity)) return "restaurant";
    if (["mall", "department_store", "supermarket"].includes(tags.shop) || (tags.shop === "yes" && tags.building === "retail")) return "shopping";
    if (["park", "garden", "nature_reserve"].includes(tags.leisure)) return "park";
    if (["attraction", "museum", "gallery", "zoo", "theme_park", "viewpoint", "artwork"].includes(tags.tourism) || tags.historic) return "tourism";
    return null;
  }

  function haversineDistance(first, second) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const latitudeDelta = radians(second.lat - first.lat);
    const longitudeDelta = radians(second.lon - first.lon);
    const value = Math.sin(latitudeDelta / 2) ** 2
      + Math.cos(radians(first.lat)) * Math.cos(radians(second.lat))
      * Math.sin(longitudeDelta / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  function formatDistance(metres) {
    return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
  }

  function overpassQuery(coordinates) {
    const around = `(around:1800,${coordinates.lat},${coordinates.lon})`;
    return `[out:json][timeout:25];(
      nwr["name"]["amenity"~"^(hospital|clinic|restaurant|cafe|fast_food|food_court|pub|bar|bus_station)$"]${around};
      nwr["name"]["healthcare"~"^(hospital|clinic)$"]${around};
      nwr["name"]["tourism"~"^(attraction|museum|gallery|zoo|theme_park|viewpoint|artwork|hotel|guest_house|motel|hostel|apartment)$"]${around};
      nwr["name"]["shop"~"^(mall|department_store|supermarket)$"]${around};
      nwr["name"]["leisure"~"^(park|garden|nature_reserve)$"]${around};
      nwr["name"]["railway"~"^(station|halt)$"]${around};
      nwr["name"]["public_transport"="station"]["bus"="yes"]${around};
      nwr["name"]["historic"]${around};
    );out center tags;`;
  }

  async function fetchNearbyPlaces(coordinates) {
    const cacheKey = `${coordinates.lat.toFixed(5)},${coordinates.lon.toFixed(5)}`;
    if (state.placesCache.has(cacheKey)) return state.placesCache.get(cacheKey);
    const lookup = state.placesQueue.then(async () => {
      if (state.placesCache.has(cacheKey)) return state.placesCache.get(cacheKey);
      const delay = Math.max(0, 1000 - (Date.now() - state.lastPlacesRequest));
      if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
      state.lastPlacesRequest = Date.now();
      const endpoints = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
        "https://overpass.nchc.org.tw/api/interpreter"
      ];
      let result = null;
      let lastStatus = "unavailable";
      for (const endpoint of endpoints) {
        try {
          const response = await fetch(`${endpoint}?data=${encodeURIComponent(overpassQuery(coordinates))}`, {
            headers: { "Accept": "application/json" }
          });
          if (response.ok) {
            result = await response.json();
            if (Array.isArray(result.elements)) break;
            result = null;
          } else {
            lastStatus = `${response.status}`;
          }
        } catch (error) {
          lastStatus = "network error";
        }
      }
      if (!result) {
        const fallbackBbox = [
          coordinates.lon - 0.016,
          coordinates.lat - 0.016,
          coordinates.lon + 0.016,
          coordinates.lat + 0.016
        ].join(",");
        const fallbackQueries = [
          ["attraction", "attraction"],
          ["shopping", "mall"],
          ["hospital", "hospital"],
          ["restaurant", "restaurant"],
          ["hotel", "hotel"],
          ["railway", "railway"],
          ["bus", "bus station"],
          ["park", "park"]
        ];
        const fallbackElements = [];
        await Promise.all(fallbackQueries.map(async ([category, query]) => {
          try {
            const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=50&lat=${coordinates.lat}&lon=${coordinates.lon}&bbox=${fallbackBbox}`;
            const response = await fetch(url);
            if (!response.ok) return;
            const photon = await response.json();
            (photon.features || []).forEach((feature) => {
              const lon = feature.geometry?.coordinates?.[0];
              const lat = feature.geometry?.coordinates?.[1];
              if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
              fallbackElements.push({
                type: "node",
                id: feature.properties.osm_id,
                lat,
                lon,
                tags: {
                  name: feature.properties.name,
                  fallback_category: category
                }
              });
            });
          } catch (error) {
            // Continue with the remaining fallback categories.
          }
        }));
        if (fallbackElements.length) {
          result = { elements: fallbackElements };
        } else {
          throw new Error(`OpenStreetMap place search is temporarily unavailable (${lastStatus}).`);
        }
      }
      const uniquePlaces = new Map();
      result.elements.forEach((element) => {
        const lat = element.lat ?? (element.center && element.center.lat);
        const lon = element.lon ?? (element.center && element.center.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const category = getPlaceCategory(element.tags || {});
        if (!category) return;
        const distance = haversineDistance(coordinates, { lat, lon });
        if (distance > 1800) return;
        const name = element.tags.name;
        if (!name) return;
        const uniqueKey = `${normalize(name)}:${category}:${lat.toFixed(5)}:${lon.toFixed(5)}`;
        if (uniquePlaces.has(uniqueKey)) return;
        uniquePlaces.set(uniqueKey, {
          id: `${element.type}-${element.id}`,
          name,
          category,
          lat,
          lon,
          distance,
          tags: element.tags || {}
        });
      });
      const places = Array.from(uniquePlaces.values()).sort((first, second) => first.distance - second.distance);
      state.placesCache.set(cacheKey, places);
      return places;
    });
    state.placesQueue = lookup.catch(() => {});
    return lookup;
  }

  function locationDescription(coordinates) {
    const address = coordinates.address;
    const district = address.suburb || address.neighbourhood || address.city_district || address.city || address.town;
    return district ? `${district}, Bengaluru` : coordinates.displayName || "Location from OpenStreetMap";
  }

  function updatePlaceCounts(places) {
    document.querySelector("#count-all").textContent = places.length;
    document.querySelectorAll(".category-chip[data-category]").forEach((chip) => {
      const category = chip.dataset.category;
      if (category === "all") return;
      let count = chip.querySelector(".category-count");
      if (!count) {
        count = document.createElement("span");
        count.className = "category-count";
        chip.append(count);
      }
      count.textContent = places.filter((place) => place.category === category).length;
    });
  }

  function renderPlaceCards() {
    const places = getVisiblePlaces();
    elements.placesList.replaceChildren();
    elements.placesCount.textContent = state.places.length
      ? `${places.length} of ${state.places.length} places`
      : "No places found";

    if (!places.length) {
      const empty = document.createElement("div");
      empty.className = "empty-places";
      const title = document.createElement("strong");
      const message = document.createElement("p");
      if (!state.places.length) {
        title.textContent = "No places found nearby";
        message.textContent = "OpenStreetMap has no matching place data for this station yet.";
      } else {
        title.textContent = "No places in this category";
        message.textContent = "Try another category or view all nearby places.";
      }
      empty.append(title, message);
      elements.placesList.append(empty);
      return;
    }

    places.forEach((place) => {
      const type = placeTypes[place.category];
      const card = document.createElement("article");
      card.className = "place-card";
      card.dataset.placeId = place.id;
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `${place.name}, ${type.label}, ${formatDistance(place.distance)} away. Show on map.`);
      const icon = document.createElement("span");
      icon.className = "place-icon";
      icon.style.color = type.color;
      icon.style.backgroundColor = type.tint;
      icon.textContent = type.icon;
      const main = document.createElement("div");
      main.className = "place-main";
      const name = document.createElement("strong");
      name.textContent = place.name;
      const category = document.createElement("small");
      category.textContent = type.label;
      const directions = document.createElement("a");
      directions.className = "place-directions";
      directions.href = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=${state.coordinates.lat}%2C${state.coordinates.lon}%3B${place.lat}%2C${place.lon}`;
      directions.target = "_blank";
      directions.rel = "noopener noreferrer";
      directions.textContent = "Walking directions ↗";
      directions.addEventListener("click", (event) => event.stopPropagation());
      main.append(name, category, directions);
      const distance = document.createElement("div");
      distance.className = "place-distance";
      const direct = document.createElement("span");
      direct.textContent = formatDistance(place.distance);
      const walk = document.createElement("small");
      walk.textContent = `~${formatDistance(place.distance * 1.25)} walk`;
      distance.append(direct, walk);
      card.append(icon, main, distance);
      elements.placesList.append(card);
    });
  }

  function getVisiblePlaces() {
    return state.category === "all"
      ? state.places
      : state.places.filter((place) => place.category === state.category);
  }

  function updateMapPlaces() {
    if (!state.map || !window.L || !state.coordinates) return;
    state.markerLayer.clearLayers();
    if (state.stationMarker) state.stationMarker.addTo(state.markerLayer);
    const visiblePlaces = getVisiblePlaces();
    visiblePlaces.forEach((place) => {
      const type = placeTypes[place.category];
      const marker = window.L.marker([place.lat, place.lon], {
        icon: makeMarkerIcon(place.category, false),
        title: place.name,
        alt: type.label
      }).bindPopup(`<strong>${escapeHtml(place.name)}</strong><span>${escapeHtml(type.label)} · ${formatDistance(place.distance)} away</span>`);
      marker.addTo(state.markerLayer);
      place.marker = marker;
    });
    const points = [[state.coordinates.lat, state.coordinates.lon], ...visiblePlaces.map((place) => [place.lat, place.lon])];
    if (points.length > 1) state.map.fitBounds(points, { padding: [30, 30], maxZoom: 15 });
    else state.map.setView(points[0], 15);
    window.setTimeout(() => state.map.invalidateSize(), 50);
  }

  function showPlaceOnMap(place) {
    if (!place || !place.marker || !state.map) return;
    const mapPanel = document.querySelector("#nearby-map");
    mapPanel.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      state.map.invalidateSize();
      state.map.setView([place.lat, place.lon], Math.max(state.map.getZoom(), 16), { animate: true });
      place.marker.openPopup();
    }, 250);
    document.querySelectorAll(".place-card").forEach((card) => {
      card.classList.toggle("active", card.dataset.placeId === place.id);
    });
  }

  async function selectStation(station, forceRefresh) {
    if (!station) return;
    closeSuggestions();
    state.selectedStation = station;
    state.coordinates = null;
    state.places = [];
    state.category = "all";
    state.requestId += 1;
    const requestId = state.requestId;
    document.querySelectorAll(".category-chip").forEach((chip) => {
      const active = chip.dataset.category === "all";
      chip.classList.toggle("active", active);
      chip.setAttribute("aria-pressed", String(active));
    });
    populateStationDetails(station);
    elements.detailSection.scrollIntoView({ behavior: "smooth", block: "start" });
    elements.nearbyIntro.textContent = `Finding places near ${shortName(station)}…`;
    elements.placesHeading.textContent = `Near ${shortName(station)}`;
    elements.placesCount.textContent = "Loading…";
    elements.placesList.innerHTML = '<div class="loading-places">Finding the station on OpenStreetMap<br>then searching nearby places…</div>';
    elements.refreshPlaces.disabled = true;
    elements.mapStatus.textContent = "Finding station location…";
    if (state.map) {
      state.markerLayer.clearLayers();
      window.setTimeout(() => state.map.invalidateSize(), 50);
    }

    try {
      const coordinates = await geocodeStation(station);
      if (requestId !== state.requestId) return;
      state.coordinates = coordinates;
      setText("#detail-location", locationDescription(coordinates));
      setText("#detail-coordinates", `${coordinates.lat.toFixed(5)}, ${coordinates.lon.toFixed(5)} (OpenStreetMap)`);
      updateStationMarker(coordinates, station);
      if (state.map) {
        state.map.setView([coordinates.lat, coordinates.lon], 15);
        window.setTimeout(() => state.map.invalidateSize(), 50);
      }
      elements.mapStatus.textContent = "Loading nearby places…";
      elements.placesList.innerHTML = '<div class="loading-places">Searching OpenStreetMap for places within 1.8 km…</div>';
      const cacheKey = `${coordinates.lat.toFixed(5)},${coordinates.lon.toFixed(5)}`;
      if (forceRefresh) state.placesCache.delete(cacheKey);
      state.places = await fetchNearbyPlaces(coordinates);
      if (requestId !== state.requestId) return;
      elements.nearbyIntro.textContent = `Explore places around ${shortName(station)}.`;
      elements.placesHeading.textContent = `Near ${shortName(station)}`;
      elements.mapStatus.textContent = `${state.places.length} places within 1.8 km`;
      updatePlaceCounts(state.places);
      renderPlaceCards();
      updateMapPlaces();
      elements.refreshPlaces.disabled = false;
    } catch (error) {
      if (requestId !== state.requestId) return;
      const message = error instanceof Error ? error.message : "The location service is unavailable.";
      elements.nearbyIntro.textContent = `Nearby place data could not be loaded for ${shortName(station)}.`;
      elements.placesCount.textContent = "Unavailable";
      elements.placesList.innerHTML = `<div class="loading-places error-places">${escapeHtml(message)}<br>Check your connection and try again.</div>`;
      elements.mapStatus.textContent = message;
      if (state.coordinates) {
        updateStationMarker(state.coordinates, station);
        if (state.map) state.map.setView([state.coordinates.lat, state.coordinates.lon], 15);
      } else {
        setText("#detail-location", "Unavailable from OpenStreetMap");
        setText("#detail-coordinates", "Unavailable from OpenStreetMap");
      }
      elements.refreshPlaces.disabled = !state.coordinates;
    }
  }

  function chooseStationByName(name) {
    const station = state.stations.find((item) => item.name === name)
      || state.stations.find((item) => [item.name, shortName(item), ...item.aliases].some((alias) => normalize(alias) === normalize(name)));
    if (station) selectStation(station, false);
  }

  function setupEvents() {
    elements.searchInput.addEventListener("input", renderSuggestions);
    elements.searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const matches = matchingStations(elements.searchInput.value);
      if (matches.length) chooseStationByName(matches[0].name);
      else renderSuggestions();
    });
    elements.searchInput.addEventListener("keydown", (event) => {
      const options = Array.from(elements.suggestions.querySelectorAll("button.suggestion-option"));
      if (event.key === "Escape") closeSuggestions();
      else if (event.key === "Enter" && options.length) {
        event.preventDefault();
        chooseStationByName(options[Math.max(state.pendingSearchIndex, 0)].dataset.stationName);
      } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && options.length) {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        state.pendingSearchIndex = state.pendingSearchIndex === -1
          ? (direction > 0 ? 0 : options.length - 1)
          : (state.pendingSearchIndex + direction + options.length) % options.length;
        elements.suggestions.querySelectorAll('[role="option"]').forEach((option, index) => {
          option.setAttribute("aria-selected", String(index === state.pendingSearchIndex));
        });
      }
    });
    elements.suggestions.addEventListener("click", (event) => {
      const button = event.target.closest("[data-station-name]");
      if (button) chooseStationByName(button.dataset.stationName);
    });
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".search-wrap")) closeSuggestions();
    });
    document.querySelectorAll(".popular-searches [data-station]").forEach((button) => {
      button.addEventListener("click", () => chooseStationByName(button.dataset.station));
    });
    document.querySelectorAll(".line-option").forEach((button) => {
      button.addEventListener("click", () => {
        state.line = button.dataset.lineFilter;
        document.querySelectorAll(".line-option").forEach((option) => {
          const active = option === button;
          option.classList.toggle("active", active);
          option.setAttribute("aria-pressed", String(active));
        });
        renderStationCards();
      });
    });
    elements.stationFilter.addEventListener("input", renderStationCards);
    elements.stationGrid.addEventListener("click", (event) => {
      const card = event.target.closest("[data-station-name]");
      if (card) chooseStationByName(card.dataset.stationName);
    });
    document.querySelector("#clear-station").addEventListener("click", () => {
      state.requestId += 1;
      state.selectedStation = null;
      state.coordinates = null;
      state.places = [];
      state.category = "all";
      elements.detailSection.hidden = true;
      elements.searchInput.value = "";
      elements.nearbyIntro.textContent = "Choose a station to discover local places around it.";
      elements.placesHeading.textContent = "Nearby places";
      elements.placesCount.textContent = "Select a station";
      elements.placesList.innerHTML = '<div class="empty-places"><span class="empty-map-icon">⌖</span><strong>Places will appear here</strong><p>Select a metro station above to find nearby places.</p></div>';
      elements.refreshPlaces.disabled = true;
      elements.mapStatus.textContent = "Select a station to load the map";
      document.querySelector("#count-all").textContent = "0";
      document.querySelectorAll(".category-chip .category-count").forEach((count) => { count.textContent = "0"; });
      document.querySelectorAll(".category-chip").forEach((chip) => {
        const active = chip.dataset.category === "all";
        chip.classList.toggle("active", active);
        chip.setAttribute("aria-pressed", String(active));
      });
      if (state.markerLayer) state.markerLayer.clearLayers();
      state.stationMarker = null;
      if (state.map) state.map.setView([12.9716, 77.5946], 12);
      renderStationCards();
    });
    document.querySelectorAll(".category-chip").forEach((button) => {
      button.addEventListener("click", () => {
        state.category = button.dataset.category;
        document.querySelectorAll(".category-chip").forEach((chip) => {
          const active = chip === button;
          chip.classList.toggle("active", active);
          chip.setAttribute("aria-pressed", String(active));
        });
        renderPlaceCards();
        updateMapPlaces();
      });
    });
    elements.placesList.addEventListener("click", (event) => {
      const card = event.target.closest("[data-place-id]");
      if (!card || event.target.closest("a")) return;
      const place = state.places.find((item) => item.id === card.dataset.placeId);
      showPlaceOnMap(place);
    });
    elements.placesList.addEventListener("keydown", (event) => {
      const card = event.target.closest(".place-card");
      if (!card || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      showPlaceOnMap(state.places.find((item) => item.id === card.dataset.placeId));
    });
    elements.refreshPlaces.addEventListener("click", () => {
      if (state.selectedStation) selectStation(state.selectedStation, true);
    });
  }

  function initialize() {
    if (!data || !Array.isArray(data.lines)) {
      document.querySelector("#station-grid").textContent = "Station data could not be loaded.";
      return;
    }
    buildStations();
    renderStationCards();
    buildMap();
    setupEvents();
  }

  initialize();
})();
