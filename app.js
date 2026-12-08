const KASPIYSK_CENTER = [42.8845, 47.6335];
const KASPIYSK_BOUNDS = L.latLngBounds([42.80, 47.50], [42.97, 47.78]);

const map = L.map('map', {
    center: KASPIYSK_CENTER,
    zoom: 13,
    minZoom: 11,
    maxZoom: 18,
    maxBounds: KASPIYSK_BOUNDS,
    maxBoundsViscosity: 0.8
});

L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenTopoMap',
    maxZoom: 17
}).addTo(map);

const TYPE_COLORS = { office: '#3498db', client: '#9b59b6', external: '#e67e22' };
const TYPE_NAMES  = { office: 'Офис', client: 'Клиент', external: 'Внешний' };

const PLATFORM_ICONS = { github: '🐙', gitlab: '🦊', bitbucket: '🪣', other: '🔗' };
const PLATFORM_NAMES = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', other: 'Другое' };

let objects  = JSON.parse(localStorage.getItem('my_projects_objects')  || '[]');
let projects = JSON.parse(localStorage.getItem('my_projects_projects') || '[]');

migrateOldData();

objects = objects.filter(o => o.type !== 'home');
persist();

function migrateOldData() {
    const oldData = localStorage.getItem('my_projects');
    if (oldData) {
        const oldObjects = JSON.parse(oldData);
        oldObjects.forEach(obj => {
            if (obj.incomeSources && obj.incomeSources.length > 0) {
                obj.incomeSources.forEach(src => {
                    projects.push({
                        id: src.id || Date.now() + Math.random(),
                        name: src.name,
                        amount: src.amount || 0,
                        desc: src.desc || '',
                        parentId: obj.id,
                        type: 'income',
                        status: 'confirmed',
                        created: src.created || new Date().toISOString()
                    });
                });
            }
        });
        localStorage.removeItem('my_projects');
    }
    // Миграция: добавляем type по умолчанию
    let changed = false;
    projects.forEach(p => {
        if (!p.type) { p.type = 'income'; changed = true; }
    });
    if (changed) persist();
}

const MAX_HISTORY = 10;
let backupHistory     = JSON.parse(localStorage.getItem('my_projects_history') || '[]');
let autoBackupEnabled = localStorage.getItem('auto_backup_enabled') === 'true';
let lastBackupDate    = localStorage.getItem('last_backup_date') || '';

let objectMarkers  = {};
let projectMarkers = {};
let searchMarker   = null;
let geocodeMarker  = null;
let currentTab     = 'projects';
let editingProjectId = null;
let editingObjectId  = null;
let isMoving      = false;
let pendingCoords = null;

function persist() {
    localStorage.setItem('my_projects_objects',  JSON.stringify(objects));
    localStorage.setItem('my_projects_projects', JSON.stringify(projects));
}

function formatMoney(n) {
    return new Intl.NumberFormat('ru-RU').format(n || 0) + ' ₽';
}

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
        {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
    ));
}

function getProjectsForObject(objectId) {
    return projects.filter(p => p.parentId === objectId);
}

function getTotalIncome() {
    return projects
        .filter(p => p.status === 'confirmed' && p.type === 'income')
        .reduce((s, p) => s + (p.amount || 0), 0);
}

/* ============ История / бэкапы ============ */
function addToHistory() {
    const now = new Date();
    const entry = {
        date: now.toISOString(),
        dateFormatted: now.toLocaleString('ru-RU'),
        count: objects.length + projects.length,
        data: { objects: JSON.parse(JSON.stringify(objects)), projects: JSON.parse(JSON.stringify(projects)) }
    };
    backupHistory.unshift(entry);
    if (backupHistory.length > MAX_HISTORY) backupHistory = backupHistory.slice(0, MAX_HISTORY);
    localStorage.setItem('my_projects_history', JSON.stringify(backupHistory));
    renderHistory();
    updateBackupStatus();

    const today = now.toISOString().slice(0, 10);
    if (autoBackupEnabled && lastBackupDate !== today) {
        downloadBackup('autobackup_' + today);
        lastBackupDate = today;
        localStorage.setItem('last_backup_date', today);
    }
}

function updateBackupStatus() {
    const statusEl = document.getElementById('backup-status');
    const infoEl   = document.getElementById('backup-info');
    const toggleEl = document.getElementById('auto-backup-toggle');
    if (backupHistory.length > 0) {
        infoEl.textContent = '✅ Последнее сохранение: ' + backupHistory[0].dateFormatted;
        statusEl.classList.remove('warning');
    } else {
        infoEl.textContent = '⚠️ Нет резервных копий';
        statusEl.classList.add('warning');
    }
    toggleEl.textContent = 'Автоскачивание: ' + (autoBackupEnabled ? 'ВКЛ (раз в день)' : 'ВЫКЛ');
}

function toggleAutoBackup() {
    autoBackupEnabled = !autoBackupEnabled;
    localStorage.setItem('auto_backup_enabled', autoBackupEnabled);
    updateBackupStatus();
    if (autoBackupEnabled) alert('✅ Автоскачивание включено!');
}

function renderHistory() {
    const historyList = document.getElementById('history-list');
    document.getElementById('history-count').textContent = backupHistory.length;
    if (backupHistory.length === 0) {
        historyList.innerHTML = '<div class="history-empty">Пока нет сохранённых версий</div>';
        return;
    }
    historyList.innerHTML = backupHistory.map((entry, idx) => `
        <div class="history-item">
            <div class="history-info">
                <div class="history-date">${entry.dateFormatted}</div>
                <div class="history-meta">${entry.count} сущностей</div>
            </div>
            <div class="history-actions">
                <button class="btn btn-info" onclick="restoreBackup(${idx})" title="Восстановить">↩</button>
                <button class="btn btn-secondary" onclick="downloadBackupAt(${idx})" title="Скачать">📥</button>
            </div>
        </div>
    `).join('');
}

function restoreBackup(idx) {
    const entry = backupHistory[idx];
    if (!entry) return;
    if (!confirm(`Восстановить версию от ${entry.dateFormatted}?`)) return;
    objects  = JSON.parse(JSON.stringify(entry.data.objects));
    projects = JSON.parse(JSON.stringify(entry.data.projects));
    persist();
    addToHistory();
    renderAll();
    alert('✅ Версия восстановлена!');
}

function downloadBackupAt(idx) {
    const entry = backupHistory[idx];
    if (!entry) return;
    const blob = new Blob([JSON.stringify(entry.data, null, 2)], {type:'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const dateStr = entry.date.slice(0, 19).replace(/[:T]/g, '-');
    a.download = `backup_${dateStr}.json`;
    a.click();
}

function toggleHistory() {
    const list  = document.getElementById('history-list');
    const arrow = document.getElementById('history-arrow');
    list.classList.toggle('open');
    arrow.textContent = list.classList.contains('open') ? '▲' : '▼';
}

function downloadBackup(namePrefix = 'my_projects') {
    const data = { objects, projects };
    const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${namePrefix}_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
}

/* ============ Вкладки ============ */
function switchTab(tab) {
    currentTab = tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelector(`.tab[data-tab="${tab}"]`).classList.add('active');
    renderList();
}

/* ============ Геокодинг ============ */
async function geocodeAddress() {
    const address = document.getElementById('geocode-address').value.trim();
    if (!address) { alert('Введи адрес'); return; }

    const statusEl = document.getElementById('geocode-status');
    statusEl.style.display = 'block';
    statusEl.className = 'geocode-status';
    statusEl.textContent = '🔍 Поиск координат...';

    try {
        const response = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1&viewbox=47.5,42.8,47.8,43.0&bounded=0`
        );
        const data = await response.json();
        if (data.length === 0) {
            statusEl.className = 'geocode-status error';
            statusEl.textContent = '❌ Адрес не найден. Попробуй другой формат.';
            return;
        }
        const result = data[0];
        pendingCoords = { lat: parseFloat(result.lat), lng: parseFloat(result.lon) };

        if (geocodeMarker) map.removeLayer(geocodeMarker);
        geocodeMarker = L.marker([pendingCoords.lat, pendingCoords.lng])
            .addTo(map)
            .bindPopup(`<b>Найденный адрес:</b><br>${escapeHtml(result.display_name)}`)
            .openPopup();
        map.setView([pendingCoords.lat, pendingCoords.lng], 17);

        statusEl.className = 'geocode-status success';
        statusEl.textContent = `✅ Координаты найдены: ${pendingCoords.lat.toFixed(5)}, ${pendingCoords.lng.toFixed(5)}`;
    } catch (err) {
        statusEl.className = 'geocode-status error';
        statusEl.textContent = '❌ Ошибка поиска. Попробуй позже.';
    }
}

/* ============ Форма проекта ============ */
function toggleProjectType() {
    const type = document.querySelector('input[name="pf-type"]:checked').value;
    document.getElementById('pf-income-fields').style.display = type === 'income' ? 'block' : 'none';
    document.getElementById('pf-pet-fields').style.display    = type === 'pet'    ? 'block' : 'none';
}

function showProjectForm(projectId = null) {
    editingProjectId = projectId;
    document.getElementById('project-form-section').style.display = 'block';
    document.getElementById('object-form-section').style.display  = 'none';
    document.getElementById('hint').style.display = 'none';
    document.getElementById('edit-mode-banner').style.display = projectId ? 'block' : 'none';

    const parentSelect = document.getElementById('pf-parent');
    const clientSelect = document.getElementById('pf-client');
    const objectOptions = objects.map(o => `<option value="${o.id}">${escapeHtml(o.name)} (${escapeHtml(o.city)})</option>`).join('');
    parentSelect.innerHTML = '<option value="">Выбери объект...</option>' + objectOptions;
    clientSelect.innerHTML = '<option value="">Без потенциального клиента</option>' + objectOptions;

    if (projectId) {
        const proj = projects.find(p => p.id === projectId);
        if (proj) {
            document.getElementById('project-form-title').textContent = '✏️ Редактирование проекта';
            document.getElementById('pf-name').value = proj.name;

            const type = proj.type || 'income';
            const radio = document.querySelector(`input[name="pf-type"][value="${type}"]`);
            if (radio) radio.checked = true;
            toggleProjectType();

            if (type === 'income') {
                document.getElementById('pf-amount').value = proj.amount || '';
            } else {
                document.getElementById('pf-platform').value = proj.platform || 'github';
                document.getElementById('pf-link').value     = proj.link || '';
            }

            document.getElementById('pf-parent').value = proj.parentId;
            clientSelect.value = proj.clientId ?? '';
            document.getElementById('pf-desc').value   = proj.desc || '';
        }
    } else {
        document.getElementById('project-form-title').textContent = 'Новый проект';
        document.querySelector('input[name="pf-type"][value="income"]').checked = true;
        toggleProjectType();
        document.getElementById('pf-name').value   = '';
        document.getElementById('pf-amount').value = '';
        document.getElementById('pf-platform').value = 'github';
        document.getElementById('pf-link').value   = '';
        document.getElementById('pf-parent').value = '';
        document.getElementById('pf-desc').value   = '';
    }
}

function cancelProjectForm() {
    document.getElementById('project-form-section').style.display = 'none';
    document.getElementById('edit-mode-banner').style.display = 'none';
    document.getElementById('hint').style.display = 'block';
    editingProjectId = null;
}

function saveProject() {
    const name = document.getElementById('pf-name').value.trim();
    const type = document.querySelector('input[name="pf-type"]:checked').value;
    const parentValue = document.getElementById('pf-parent').value;
    const clientValue = document.getElementById('pf-client').value;
    const parentId = objects.find(o => String(o.id) === parentValue)?.id ?? null;
    const clientId = objects.find(o => String(o.id) === clientValue)?.id ?? null;
    const desc = document.getElementById('pf-desc').value.trim();

    if (!name)     { alert('Введи название проекта'); return; }
    if (parentId === null) { alert('Выбери объект для привязки'); return; }

    let amount = 0, platform = null, link = null;
    if (type === 'income') {
        amount = parseFloat(document.getElementById('pf-amount').value) || 0;
    } else {
        platform = document.getElementById('pf-platform').value;
        link     = document.getElementById('pf-link').value.trim();
    }

    if (editingProjectId) {
        const proj = projects.find(p => p.id === editingProjectId);
        if (proj) {
            proj.name = name; proj.type = type; proj.parentId = parentId; proj.desc = desc;
            proj.amount = amount; proj.platform = platform; proj.link = link;
            proj.clientId = clientId;
        }
    } else {
        projects.push({
            id: Date.now(), name, type, amount, platform, link, parentId, clientId, desc,
            status: 'confirmed',
            created: new Date().toISOString()
        });
    }
    persist(); addToHistory(); renderAll(); cancelProjectForm();
}

/* ============ Форма объекта ============ */
function showObjectForm(objectId = null) {
    editingObjectId = objectId;
    pendingCoords = null;
    document.getElementById('object-form-section').style.display = 'block';
    document.getElementById('project-form-section').style.display = 'none';
    document.getElementById('hint').style.display = 'none';
    document.getElementById('edit-mode-banner').style.display = objectId ? 'block' : 'none';
    document.getElementById('geocode-status').style.display = 'none';

    const typeSelect = document.getElementById('of-type');
    if (objectId) {
        const obj = objects.find(o => o.id === objectId);
        if (obj) {
            document.getElementById('object-form-title').textContent = '✏️ Редактирование объекта';
            typeSelect.value = obj.type;
            document.getElementById('of-name').value    = obj.name;
            document.getElementById('of-city').value    = obj.city;
            document.getElementById('of-address').value = obj.address || '';
            document.getElementById('of-desc').value    = obj.desc || '';
            document.getElementById('geocode-address').value = obj.address + ', ' + obj.city;
        }
    } else {
        document.getElementById('object-form-title').textContent = 'Новый объект';
        typeSelect.value = 'office';
        ['of-name','of-city','of-address','of-desc','geocode-address'].forEach(id => document.getElementById(id).value = '');
    }
}

function cancelObjectForm() {
    document.getElementById('object-form-section').style.display = 'none';
    document.getElementById('edit-mode-banner').style.display = 'none';
    document.getElementById('hint').style.display = 'block';
    editingObjectId = null;
    pendingCoords = null;
    if (geocodeMarker) { map.removeLayer(geocodeMarker); geocodeMarker = null; }
}

function saveObject() {
    const name    = document.getElementById('of-name').value.trim();
    const type    = document.getElementById('of-type').value;
    const city    = document.getElementById('of-city').value.trim();
    const address = document.getElementById('of-address').value.trim();
    const desc    = document.getElementById('of-desc').value.trim();

    if (!name) { alert('Введи название'); return; }
    if (!city) { alert('Введи город'); return; }

    if (editingObjectId) {
        const obj = objects.find(o => o.id === editingObjectId);
        if (obj) {
            obj.name = name; obj.type = type; obj.city = city; obj.address = address; obj.desc = desc;
            if (pendingCoords) { obj.lat = pendingCoords.lat; obj.lng = pendingCoords.lng; }
        }
    } else {
        if (!pendingCoords) { alert('Сначала найди координаты через геокодер'); return; }
        objects.push({
            id: Date.now(), name, type, city, address, desc,
            lat: pendingCoords.lat, lng: pendingCoords.lng,
            confirmed: true,
            created: new Date().toISOString()
        });
    }
    persist(); addToHistory(); renderAll(); cancelObjectForm();
}

/* ============ Удаление / статус ============ */
function deleteProject(id) {
    if (!confirm('Удалить проект?')) return;
    projects = projects.filter(p => p.id !== id);
    persist(); addToHistory(); renderAll();
}

function deleteObject(id) {
    if (!confirm('Удалить объект и все привязанные проекты?')) return;
    objects  = objects.filter(o => o.id !== id);
    projects = projects.filter(p => p.parentId !== id);
    projects.forEach(p => {
        if (p.clientId === id) p.clientId = null;
    });
    persist(); addToHistory(); renderAll();
}

function toggleProjectStatus(id) {
    const proj = projects.find(p => p.id === id);
    if (proj) {
        proj.status = proj.status === 'confirmed' ? 'pending' : 'confirmed';
        persist(); addToHistory(); renderAll();
    }
}

function cancelMove() {
    isMoving = false;
    document.getElementById('hint-moving').style.display = 'none';
    document.getElementById('hint').style.display = 'block';
}

function startMoveObject(id) {
    editingObjectId = id;
    isMoving = true;
    document.getElementById('object-form-section').style.display = 'none';
    document.getElementById('hint').style.display = 'none';
    document.getElementById('hint-moving').style.display = 'block';

    map.once('click', (e) => {
        const obj = objects.find(o => o.id === id);
        if (obj) {
            obj.lat = e.latlng.lat; obj.lng = e.latlng.lng;
            persist(); addToHistory(); renderAll();
        }
        isMoving = false;
        document.getElementById('hint-moving').style.display = 'none';
        document.getElementById('hint').style.display = 'block';
    });
}

/* ============ Рендер маркеров ============ */
function renderMarkers() {
    Object.values(objectMarkers).forEach(m => map.removeLayer(m));
    Object.values(projectMarkers).forEach(m => {
        map.removeLayer(m.marker);
        map.removeLayer(m.line);
        if (m.arrow) map.removeLayer(m.arrow);
        if (m.clientLine) map.removeLayer(m.clientLine);
    });
    objectMarkers  = {};
    projectMarkers = {};

    // Объекты
    objects.forEach(obj => {
        const color = TYPE_COLORS[obj.type] || '#34495e';
        const labelHtml = `<div class="object-label ${obj.type}">${escapeHtml(obj.name)}</div>`;
        const marker = L.marker([obj.lat, obj.lng], {
            icon: L.divIcon({ html: labelHtml, className: '', iconSize: null, iconAnchor: [0, 0] })
        }).addTo(map);

        const objProjects = getProjectsForObject(obj.id);
        const totalIncome = objProjects
            .filter(p => p.status === 'confirmed' && p.type === 'income')
            .reduce((s, p) => s + (p.amount || 0), 0);

        let popupContent = `
            <b>${escapeHtml(obj.name)}</b><br>
            <span style="color:${color}">${TYPE_NAMES[obj.type]}</span> · ${escapeHtml(obj.city)}<br>
            ${obj.address ? escapeHtml(obj.address) + '<br>' : ''}
            ${obj.desc ? '<i>' + escapeHtml(obj.desc) + '</i><br>' : ''}
        `;
        if (objProjects.length > 0) {
            popupContent += `<div style="margin-top:8px;"><b>Проекты (${objProjects.length}):</b>`;
            objProjects.forEach(p => {
                const icon = p.type === 'pet' ? '🔧' : ((p.amount || 0) > 0 ? '💰' : '📊');
                const sum  = p.type === 'pet' ? PLATFORM_NAMES[p.platform] || '' : formatMoney(p.amount);
                popupContent += `<div style="font-size:11px;padding:2px 0;">${icon} ${escapeHtml(p.name)}${sum ? ' · ' + escapeHtml(sum) : ''}</div>`;
            });
            popupContent += `<div style="margin-top:4px;font-weight:700;color:#27ae60;">Доход: ${formatMoney(totalIncome)}</div></div>`;
        }
        popupContent += `
            <div class="popup-actions">
                <button class="btn btn-warning" onclick="editObject(${obj.id})">✏️ Изменить</button>
                <button class="btn btn-info" onclick="startMoveObject(${obj.id})">📍 Переместить</button>
                <button class="btn btn-danger" onclick="deleteObject(${obj.id})">✕ Удалить</button>
            </div>
        `;
        marker.bindPopup(popupContent);
        marker.on('click', () => highlightListItem('obj-' + obj.id));
        objectMarkers[obj.id] = marker;
    });

    // Проекты
    projects.forEach((proj) => {
        const parent = objects.find(o => o.id === proj.parentId);
        if (!parent) return;

        const siblings = getProjectsForObject(proj.parentId);
        const idx   = siblings.findIndex(p => p.id === proj.id);
        const total = siblings.length;
        const angle = (2 * Math.PI * idx) / total - Math.PI / 2;

        const latRad = parent.lat * Math.PI / 180;
        const R = 0.004 + 0.0015 * Math.floor(idx / 8);
        const projLat = proj.lat ?? (parent.lat + R * Math.cos(angle) * Math.cos(latRad));
        const projLng = proj.lng ?? (parent.lng + R * Math.sin(angle));

        const projType    = proj.type || 'income';
        const amount      = proj.amount || 0;
        const isPet       = projType === 'pet';
        const hasIncome   = !isPet && amount > 0;
        const isConfirmed = proj.status === 'confirmed';

        // Цвет и направление стрелки
        let lineColor, arrowColor, arrowDirection, lineClass;
        if (isPet) {
            lineColor     = isConfirmed ? '#3498db' : '#95a5a6';
            arrowColor    = lineColor;
            arrowDirection = 'outgoing'; // от объекта → к проекту
            lineClass     = isConfirmed ? 'flow-line-reverse' : '';
        } else if (hasIncome) {
            lineColor     = isConfirmed ? '#27ae60' : '#95a5a6';
            arrowColor    = lineColor;
            arrowDirection = 'incoming'; // от проекта → к объекту
            lineClass     = isConfirmed ? 'flow-line' : '';
        } else {
            lineColor      = '#b0b8bd';
            arrowDirection = null;
            lineClass      = '';
        }

        // Метка проекта
        const platformIcon = isPet ? (PLATFORM_ICONS[proj.platform] || '🔗') : '';
        const labelHtml = `
            <div class="project-label ${isConfirmed ? '' : 'pending'} ${hasIncome ? 'has-income' : ''} ${isPet ? 'pet' : ''}">
                <span class="project-name">${isPet ? platformIcon + ' ' : (hasIncome ? '💰 ' : '')}${escapeHtml(proj.name)}</span>
                <span class="project-sum">${isPet ? (PLATFORM_NAMES[proj.platform] || '') : formatMoney(amount)}</span>
            </div>
        `;
        const marker = L.marker([projLat, projLng], {
            draggable: true,
            icon: L.divIcon({ html: labelHtml, className: '', iconSize: null, iconAnchor: [0, 0] })
        }).addTo(map);

        // Линия
        const line = L.polyline([[projLat, projLng], [parent.lat, parent.lng]], {
            color: lineColor,
            weight: (hasIncome || isPet) ? 2.5 : 1,
            opacity: (hasIncome || isPet) ? 0.9 : 0.35,
            dashArray: (hasIncome || isPet) ? '6 6' : '3 5',
            className: lineClass
        }).addTo(map);

        // Стрелка
        let arrow = null;
        if (arrowDirection) {
            const size = isPet ? 16 : Math.max(12, Math.min(24, 10 + Math.log10(amount + 1) * 2.5));
            arrow = L.marker([projLat, projLng], {
                interactive: false,
                icon: L.divIcon({
                    className: '',
                    iconSize: [size, size],
                    iconAnchor: [size / 2, size / 2],
                    html: `<svg width="${size}" height="${size}" viewBox="0 0 14 14"
                                style="display:block;">
                             <path d="M0 0 L14 7 L0 14 L4 7 Z" fill="${arrowColor}"/>
                           </svg>`
                })
            }).addTo(map);
        }

        const parentPosition = L.latLng(parent.lat, parent.lng);
        const client = objects.find(o => o.id === proj.clientId);
        const clientPosition = client ? L.latLng(client.lat, client.lng) : null;
        const clientLine = client ? L.polyline([marker.getLatLng(), clientPosition], {
            color: '#7c3aed',
            weight: 3,
            dashArray: '6 6',
            className: isConfirmed ? 'flow-line' : ''
        }).bindTooltip(`Потенциальный клиент: ${escapeHtml(client.name)}`, { sticky: true }).addTo(map) : null;

        function updateProjectConnection() {
            const projectPosition = marker.getLatLng();
            line.setLatLngs([projectPosition, parentPosition]);
            if (clientLine) clientLine.setLatLngs([projectPosition, clientPosition]);
            if (!arrow) return;

            const incoming = arrowDirection === 'incoming';
            const from = map.project(incoming ? projectPosition : parentPosition);
            const to = map.project(incoming ? parentPosition : projectPosition);
            const delta = to.subtract(from);
            const angle = Math.atan2(delta.y, delta.x) * 180 / Math.PI;
            arrow.setLatLng(map.unproject(from.add(delta.multiplyBy(0.78))));
            arrow.getElement().firstElementChild.style.transform = `rotate(${angle}deg)`;
        }

        updateProjectConnection();
        marker.on('drag', updateProjectConnection);
        marker.on('dragend', () => {
            const { lat, lng } = marker.getLatLng();
            proj.lat = lat;
            proj.lng = lng;
            updateProjectConnection();
            persist();
            addToHistory();
        });

        // Popup
        let popupContent = `<b>${escapeHtml(proj.name)}</b><br>`;
        if (isPet) {
            popupContent += `<div style="color:#3498db;font-weight:600;margin:4px 0;">🔧 Пет-проект</div>`;
            if (proj.platform) {
                popupContent += `<div>${PLATFORM_ICONS[proj.platform] || '🔗'} ${PLATFORM_NAMES[proj.platform] || proj.platform}</div>`;
            }
            if (proj.link) {
                popupContent += `<a class="popup-link" href="${escapeHtml(proj.link)}" target="_blank" rel="noopener">🔗 Открыть репозиторий</a>`;
            }
            popupContent += `<div style="margin-top:6px;font-size:11px;color:#888;">📍 Привязан к: ${escapeHtml(parent.name)}</div>`;
        } else {
            popupContent += `<div class="popup-amount">${formatMoney(amount)}</div>`;
            popupContent += `${hasIncome ? '💸 Доход идёт в: ' : '📍 Привязан к: '}${escapeHtml(parent.name)}<br>`;
        }
        if (client) popupContent += `<div>🎯 Потенциальный клиент: ${escapeHtml(client.name)}</div>`;
        if (proj.desc) popupContent += '<i>' + escapeHtml(proj.desc) + '</i><br>';
        popupContent += `
            <div class="popup-actions">
                <button class="btn btn-warning" onclick="editProject(${proj.id})">✏️ Изменить</button>
                <button class="btn btn-secondary" onclick="toggleProjectStatus(${proj.id})">${isConfirmed ? '↩ Скрыть' : '✅ Подтвердить'}</button>
                <button class="btn btn-danger" onclick="deleteProject(${proj.id})">✕ Удалить</button>
            </div>
        `;
        marker.bindPopup(popupContent);
        marker.on('click', () => highlightListItem('proj-' + proj.id));
        projectMarkers[proj.id] = { marker, line, arrow, clientLine };
    });
}

function editProject(id) { switchTab('projects'); showProjectForm(id); }
function editObject(id)  { switchTab('objects');  showObjectForm(id);  }

/* ============ Списки ============ */
function renderList() {
    const container = document.getElementById('list-container');
    if (currentTab === 'projects') renderProjectsList(container);
    else renderObjectsList(container);
}

function renderProjectsList(container) {
    if (projects.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">📊</div>
                <div>Пока нет проектов</div>
                <div style="font-size:11px;margin-top:8px;">Нажми "+ Проект" чтобы добавить</div>
            </div>`;
        return;
    }
    const confirmed = projects.filter(p => p.status === 'confirmed');
    const pending   = projects.filter(p => p.status === 'pending');
    let html = '';

    const renderItem = (p) => {
        const parent = objects.find(o => o.id === p.parentId);
        const isPet  = p.type === 'pet';
        const amount = p.amount || 0;
        const icon   = isPet ? (PLATFORM_ICONS[p.platform] || '🔧') : (amount > 0 ? '💰' : '📊');
        const badgeClass = isPet ? 'status-confirmed pet' : 'status-confirmed';
        const statusIcon = p.status === 'pending' ? '⏳' : icon;

        let meta = '';
        if (isPet) {
            const platformName = PLATFORM_NAMES[p.platform] || p.platform || '';
            meta = `<div class="project-meta">${PLATFORM_ICONS[p.platform] || '🔗'} ${escapeHtml(platformName)}${p.link ? ` · <a href="${escapeHtml(p.link)}" target="_blank" rel="noopener">ссылка ↗</a>` : ''}</div>`;
        }

        return `
            <div class="project-item ${isPet ? 'pet' : ''} ${p.status === 'pending' ? 'pending' : ''}" data-id="proj-${p.id}" onclick="focusProject(${p.id})">
                <div class="project-title">
                    <span class="status-badge ${p.status === 'pending' ? 'status-pending' : badgeClass}">${statusIcon}</span>
                    ${escapeHtml(p.name)}
                </div>
                ${!isPet ? `<div class="project-amount">${formatMoney(amount)}</div>` : ''}
                <div class="project-parent">📍 ${parent ? escapeHtml(parent.name) : 'Не привязан'}</div>
                ${meta}
                ${p.desc ? `<div class="project-meta">${escapeHtml(p.desc)}</div>` : ''}
                <div class="item-actions">
                    <button class="btn btn-warning" onclick="event.stopPropagation();editProject(${p.id})">✏️ Изменить</button>
                    <button class="btn btn-secondary" onclick="event.stopPropagation();toggleProjectStatus(${p.id})">${p.status === 'confirmed' ? '↩ Скрыть' : '✅ Подтвердить'}</button>
                    <button class="btn btn-danger" onclick="event.stopPropagation();deleteProject(${p.id})">✕ Удалить</button>
                </div>
            </div>`;
    };

    if (confirmed.length > 0) {
        html += '<div class="section-header">✅ Подтверждённые проекты</div>';
        html += confirmed.sort((a, b) => (b.amount || 0) - (a.amount || 0)).map(renderItem).join('');
    }
    if (pending.length > 0) {
        html += '<div class="section-header">⏳ Ожидают подтверждения</div>';
        html += pending.map(renderItem).join('');
    }
    container.innerHTML = html;
}

function renderObjectsList(container) {
    if (objects.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">📍</div>
                <div>Пока нет объектов</div>
                <div style="font-size:11px;margin-top:8px;">Нажми "+ Объект" чтобы добавить</div>
            </div>`;
        return;
    }
    let html = '<div class="section-header">📍 Все объекты</div>';
    html += objects.map(o => renderObjectItem(o)).join('');
    container.innerHTML = html;
}

function renderObjectItem(obj) {
    const objProjects = getProjectsForObject(obj.id);
    const totalIncome = objProjects
        .filter(p => p.status === 'confirmed' && p.type === 'income')
        .reduce((s, p) => s + (p.amount || 0), 0);
    const petCount = objProjects.filter(p => p.type === 'pet').length;
    const color = TYPE_COLORS[obj.type] || '#34495e';

    let metaLine = '';
    if (objProjects.length === 0) {
        metaLine = '<i style="color:#999">Нет проектов</i>';
    } else {
        const parts = [];
        if (totalIncome > 0) parts.push(`<span style="color:#27ae60;font-weight:600;">💰 ${formatMoney(totalIncome)}</span>`);
        if (petCount > 0)    parts.push(`<span style="color:#3498db;font-weight:600;">🔧 ${petCount} пет</span>`);
        const otherCount = objProjects.length - petCount - objProjects.filter(p => p.type === 'income' && (p.amount || 0) > 0).length;
        if (otherCount > 0)  parts.push(`<span style="color:#95a5a6;">📊 ${otherCount} без дохода</span>`);
        metaLine = parts.join(' · ') || `<span style="color:#95a5a6;">${objProjects.length} проектов</span>`;
    }

    return `
        <div class="object-item" data-id="obj-${obj.id}" onclick="focusObject(${obj.id})">
            <div class="object-title">
                <span class="type-badge" style="background:${color}">${TYPE_NAMES[obj.type]}</span>
                ${escapeHtml(obj.name)}
            </div>
            <div class="object-meta">
                📍 ${escapeHtml(obj.city)}${obj.address ? ', ' + escapeHtml(obj.address) : ''}<br>
                ${metaLine}
            </div>
            <div class="item-actions">
                <button class="btn btn-warning" onclick="event.stopPropagation();editObject(${obj.id})">✏️ Изменить</button>
                <button class="btn btn-info" onclick="event.stopPropagation();startMoveObject(${obj.id})">📍 Переместить</button>
                <button class="btn btn-danger" onclick="event.stopPropagation();deleteObject(${obj.id})">✕ Удалить</button>
            </div>
        </div>`;
}

/* ============ Шапка: разбивка по проектам ============ */
function renderHeaderProjects() {
    const box = document.getElementById('header-projects');
    const confirmed = projects.filter(p => p.status === 'confirmed').sort((a,b) => (b.amount || 0) - (a.amount || 0));
    const pending   = projects.filter(p => p.status === 'pending').sort((a,b) => (b.amount || 0) - (a.amount || 0));
    const all = [...confirmed, ...pending];

    if (all.length === 0) {
        box.innerHTML = '<div class="header-empty">Пока нет проектов — нажми «+ Проект»</div>';
        return;
    }
    box.innerHTML = all.map(p => {
        const parent = objects.find(o => o.id === p.parentId);
        const isPet  = p.type === 'pet';
        const amount = p.amount || 0;
        let icon, sumText;
        if (p.status === 'pending') {
            icon = '⏳';
            sumText = isPet ? (PLATFORM_NAMES[p.platform] || 'пет') : formatMoney(amount);
        } else if (isPet) {
            icon = '🔧';
            sumText = PLATFORM_NAMES[p.platform] || 'пет';
        } else if (amount > 0) {
            icon = '💰';
            sumText = formatMoney(amount);
        } else {
            icon = '📊';
            sumText = '0 ₽';
        }
        return `
            <div class="header-project-row ${isPet ? 'pet' : ''} ${p.status === 'pending' ? 'pending' : ''}"
                 title="${escapeHtml(parent ? '→ ' + parent.name : 'Не привязан')}"
                 onclick="switchTab('projects');focusProject(${p.id})">
                <span class="hp-name">${icon} ${escapeHtml(p.name)}</span>
                <span class="hp-sum">${sumText}</span>
            </div>`;
    }).join('') + `
        <div class="header-total">
            <span>💰 Итого (${confirmed.filter(p => p.type === 'income').length})</span>
            <span>${formatMoney(getTotalIncome())}</span>
        </div>`;
}

function toggleHeaderProjects() {
    const box = document.getElementById('header-projects');
    const hidden = box.style.display === 'none';
    box.style.display = hidden ? 'block' : 'none';
    document.getElementById('header-toggle').textContent = hidden ? '▼ скрыть' : '▶ показать';
}

/* ============ Статистика ============ */
function renderStats() {
    const confirmedProjects = projects.filter(p => p.status === 'confirmed');
    const totalIncome = confirmedProjects
        .filter(p => p.type === 'income')
        .reduce((s, p) => s + (p.amount || 0), 0);

    document.getElementById('stat-projects').textContent = confirmedProjects.length + ' проектов';
    document.getElementById('stat-objects').textContent  = objects.length + ' объектов';
    document.getElementById('stat-sum').textContent      = formatMoney(totalIncome);

    document.getElementById('tab-count-projects').textContent = `(${projects.length})`;
    document.getElementById('tab-count-objects').textContent  = `(${objects.length})`;

    renderHeaderProjects();
}

function renderAll() {
    renderMarkers();
    renderList();
    renderStats();
}

function focusProject(id) {
    const proj = projects.find(p => p.id === id);
    if (!proj) return;
    if (projectMarkers[id]) {
        map.setView(projectMarkers[id].marker.getLatLng(), 16);
        projectMarkers[id].marker.openPopup();
    }
    highlightListItem('proj-' + id);
}

function focusObject(id) {
    const obj = objects.find(o => o.id === id);
    if (!obj) return;
    map.setView([obj.lat, obj.lng], 15);
    objectMarkers[id].openPopup();
    highlightListItem('obj-' + id);
}

function highlightListItem(dataId) {
    document.querySelectorAll('.project-item, .object-item').forEach(el => el.classList.remove('active'));
    const el = document.querySelector(`[data-id="${dataId}"]`);
    if (el) { el.classList.add('active'); el.scrollIntoView({behavior:'smooth', block:'center'}); }
}

/* ============ Поиск адреса ============ */
async function searchAddress() {
    const query = document.getElementById('search-input').value.trim();
    if (!query) return;
    const resultsDiv = document.getElementById('search-results');
    resultsDiv.innerHTML = '<div class="loading">Поиск...</div>';
    resultsDiv.style.display = 'block';
    try {
        const response = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&viewbox=47.5,42.8,47.8,43.0&bounded=0`
        );
        const data = await response.json();
        if (data.length === 0) { resultsDiv.innerHTML = '<div class="loading">Ничего не найдено</div>'; return; }
        resultsDiv.innerHTML = data.map(item => `
            <div class="search-result-item" onclick="goToSearchResult(${item.lat}, ${item.lon}, '${escapeHtml(item.display_name).replace(/'/g, "\\'")}')">
                📍 ${escapeHtml(item.display_name)}
            </div>`).join('');
    } catch (err) {
        resultsDiv.innerHTML = '<div class="loading">Ошибка поиска</div>';
    }
}

function goToSearchResult(lat, lon, displayName) {
    map.setView([lat, lon], 16);
    if (searchMarker) map.removeLayer(searchMarker);
    searchMarker = L.marker([lat, lon]).addTo(map);
    searchMarker.bindPopup(`<b>Результат поиска</b><br>${displayName}`).openPopup();
    document.getElementById('search-results').style.display = 'none';
}

document.getElementById('search-input').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') searchAddress();
});

/* ============ Экспорт / Импорт ============ */
function exportData() { downloadBackup('my_projects'); }

function importData(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);
            if (Array.isArray(data.objects) && Array.isArray(data.projects)) {
                if (!confirm(`Импортировать ${data.objects.length} объектов и ${data.projects.length} проектов?`)) return;
                const objectIds = new Map(data.objects.map(obj => [String(obj.id), obj.id]));
                const importedProjects = data.projects.map(project => ({
                    ...project,
                    parentId: objectIds.get(String(project.parentId)) ?? project.parentId,
                    clientId: objectIds.get(String(project.clientId)) ?? project.clientId
                }));
                objects  = data.objects;
                projects = importedProjects;
                persist(); addToHistory(); renderAll();
                alert('✅ Импортировано!');
            }
        } catch(err) { alert('Ошибка файла'); }
    };
    reader.readAsText(file);
}

/* ============ Старт ============ */
renderAll();
renderHistory();
updateBackupStatus();
