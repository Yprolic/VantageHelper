-- 万境奇旅 Tabletop Simulator 全局控制脚本（懒加载版）。
-- 首屏不生成1713张实体牌、不载入34张图集、不解码全部故事。

LIVE_CARDS = {}
CARD_CHUNKS = {}
STORY_CHUNKS = {}
STORY_LOOKUPS = {}
SEARCH_RESULTS = {}
SEARCH_QUERY = {}
STORY_QUERY = {}
STORY_BOOK = {}
SEARCH_TASKS = {}
RUNTIME_SLOTS = {}
RECYCLE_PENDING = {}
RECYCLE_SEQUENCE = 0
CONSOLE_GUID = nil
ACTIVE_CONSOLE = nil
CONSOLE_PANEL = {}
PHYSICAL_CARD_QUERY = {}
PHYSICAL_STORY_QUERY = {}
OBJECT_XML_ENABLED = false
LAST_SEARCH_COLOR = "White"

local SETUP_SKILLS = {
    move = {zh = "移动", character = "朱尔斯", card = 1435, escape = 2},
    look = {zh = "查看", character = "索伦", card = 1436, escape = 3},
    engage = {zh = "接触", character = "埃米利安", card = 1437, escape = 4},
    help = {zh = "帮助", character = "艾拉", card = 1438, escape = 5},
    take = {zh = "获取", character = "阿里尔", card = 1439, escape = 6},
    overpower = {zh = "压制", character = "蒂娜", card = 1440, escape = 7},
}
local SETUP_SKILL_ORDER = {"move", "look", "engage", "help", "take", "overpower"}
local SETUP_DIFFICULTIES = {
    {name = "谨慎", stats = 6}, {name = "务实", stats = 5},
    {name = "无畏", stats = 4}, {name = "莽撞", stats = 3},
}
local CRASH_LOCATIONS = {
    ["move|move"] = 761, ["look|look"] = 691, ["engage|engage"] = 770,
    ["help|help"] = 683, ["take|take"] = 694, ["overpower|overpower"] = 780,
    ["look|move"] = 787, ["engage|look"] = 387, ["engage|help"] = 385,
    ["help|take"] = 709, ["overpower|take"] = 301, ["engage|overpower"] = 676,
    ["help|move"] = 667, ["look|take"] = 664, ["help|overpower"] = 680,
    ["help|look"] = 705, ["move|take"] = 316, ["look|overpower"] = 351,
    ["move|overpower"] = 773, ["engage|move"] = 668, ["engage|take"] = 305,
}
local WORLD_BOOK_LOCATIONS = {
    [0] = {title = "万境之书末页 · 地点000 旅者号", body = "收到‘旅者号’发出的神秘信号数周后，你们的飞船抵达一颗未知行星的轨道。创建包含8+每名玩家2枚挑战骰的公共骰池；选择角色与难度；首位玩家获得两项任务技能，然后所有人前往地点001。"},
    [1] = {title = "秘密之书背面 · 地点001 紧急撤离", body = "飞船发生故障！你们只有几秒钟可以逃生。每名玩家获得一项与已有技能类型不同、且彼此不同的技能，并前往对应逃生地点：移动002、查看003、接触004、帮助005、获取006、压制007。"},
}
-- 开局流程已从桌面控制台移除；旧存档中的登记数据只为兼容保留。
-- 控制台无论新开还是载入旧存档，都默认进入编号找牌页。
SETUP = {stage = "config", panel = "finder", player_count = 2, difficulty = 3, players = {}, current = 1, mission = {}, pending = {}}

TAKE_POSITIONS = {
    {x = -34.0, y = 3, z = -19.0}, {x = -27.0, y = 3, z = -19.0}, {x = -20.0, y = 3, z = -19.0},
    {x = -34.0, y = 3, z = -13.4}, {x = -27.0, y = 3, z = -13.4}, {x = -20.0, y = 3, z = -13.4},
}
TAKE_POSITION = TAKE_POSITIONS[1]
DICE_POOL = {x = 15.0, y = 2, z = 4.8}
BOOST_POOL = {x = 12.0, y = 2, z = 7.5}

local TOKEN_COLORS = {
    move = {0.22, 0.66, 1.00}, blue = {0.22, 0.66, 1.00},
    look = {0.66, 0.42, 1.00}, purple = {0.66, 0.42, 1.00},
    engage = {1.00, 0.62, 0.18}, orange = {1.00, 0.62, 0.18},
    help = {0.28, 0.78, 0.43}, green = {0.28, 0.78, 0.43},
    take = {0.95, 0.77, 0.25}, yellow = {0.95, 0.77, 0.25},
    overpower = {1.00, 0.35, 0.37}, red = {1.00, 0.35, 0.37},
}
local TOKEN_COLOR_ORDER = {"move", "look", "engage", "help", "take", "overpower"}

function reinforcementTint(meta, index)
    local first = (meta and meta.dice_slots and meta.dice_slots[1]) or {}
    local key = first.color or first.family
    if not key or not TOKEN_COLORS[key] then
        key = TOKEN_COLOR_ORDER[((tonumber(index) or 1) - 1) % #TOKEN_COLOR_ORDER + 1]
    end
    return TOKEN_COLORS[key] or {0.95, 0.95, 0.95}
end

function consoleObject()
    if ACTIVE_CONSOLE and getObjectFromGUID(ACTIVE_CONSOLE.getGUID()) then return ACTIVE_CONSOLE end
    if CONSOLE_GUID then
        local current = getObjectFromGUID(CONSOLE_GUID)
        if current then return current end
    end
    local objects = getObjectsWithTag("finder_anchor")
    if #objects == 0 then return nil end
    CONSOLE_GUID = objects[1].getGUID()
    return objects[1]
end

function consoleObjects()
    local objects = getObjectsWithTag("finder_anchor")
    table.sort(objects, function(first, second)
        local first_meta = decodeNotes(first.getGMNotes()) or {}
        local second_meta = decodeNotes(second.getGMNotes()) or {}
        return (tonumber(first_meta.player_index) or 99) < (tonumber(second_meta.player_index) or 99)
    end)
    return objects
end

function uiSetValue(id, value)
    if not OBJECT_XML_ENABLED then return end
    local console = consoleObject()
    if console then pcall(function() console.UI.setValue(id, tostring(value or "")) end) end
end

function uiSetAttribute(id, attribute, value)
    if not OBJECT_XML_ENABLED then return end
    local console = consoleObject()
    if console then pcall(function() console.UI.setAttribute(id, attribute, tostring(value)) end) end
end

function uiGetValue(id)
    if not OBJECT_XML_ENABLED then return "" end
    local console = consoleObject()
    if not console then return "" end
    local ok, value = pcall(function() return console.UI.getValue(id) end)
    return ok and value or ""
end

function uiShow(id)
    if not OBJECT_XML_ENABLED then return end
    local console = consoleObject()
    if console then pcall(function() console.UI.show(id) end) end
end

function uiHide(id)
    if not OBJECT_XML_ENABLED then return end
    local console = consoleObject()
    if console then pcall(function() console.UI.hide(id) end) end
end

function ensureConsole()
    for _, console in ipairs(consoleObjects()) do
        console.setLock(true)
        renderPhysicalConsole(console)
    end
end

-- 桌面实体控制台。部分 TTS 环境不会绘制 Object XML UI，因此所有必要操作
-- 同时由 createButton/createInput 生成在锁定物体上，不依赖屏幕或 XML 面板。
function physicalNoop(object, player_color, alt_click) end

function consoleButton(label, callback, x, z, width, height, color, tooltip, font_size)
    local console = consoleObject()
    if not console then return end
    console.createButton({
        label = label or "", click_function = callback or "physicalNoop", function_owner = Global,
        position = {x, 13, z}, rotation = {0, 0, 0}, scale = {1, 1, 1},
        width = math.floor(width or 500),
        height = math.floor(height or 100),
        font_size = math.floor(font_size or 72),
        color = color or {0.40, 0.40, 0.40, 1}, font_color = {1, 1, 1, 1},
        hover_color = {0.56, 0.56, 0.56, 1}, press_color = {0.25, 0.25, 0.25, 1},
        tooltip = tooltip or "",
    })
end

function consoleInput(label, callback, x, z, width)
    local console = consoleObject()
    if not console then return end
    console.createInput({
        input_function = callback, function_owner = Global, label = label or "",
        position = {x, 13, z}, rotation = {0, 0, 0}, scale = {1, 1, 1},
        width = math.floor(width or 650), height = 150, font_size = 100, alignment = 3,
        color = {0.40, 0.40, 0.40, 1}, font_color = {1, 1, 1, 1},
        validation = 1, tab = 2, tooltip = label or "",
    })
end

function physicalColor(player_color)
    if type(player_color) == "string" and player_color ~= "" then return player_color end
    return "White"
end

function physicalSelectedObjects(player_color)
    local target = physicalColor(player_color)
    local ok, players = pcall(function() return Player.getPlayers() end)
    if not ok or not players then return {} end
    for _, seated in ipairs(players) do
        local color_ok, color = pcall(function() return seated.color end)
        if color_ok and color == target then
            local selected_ok, selected = pcall(function() return seated.getSelectedObjects() end)
            return selected_ok and selected or {}
        end
    end
    return {}
end

function physicalPlayer(player_color)
    local color = physicalColor(player_color)
    return {
        color = color,
        getSelectedObjects = function() return physicalSelectedObjects(color) end,
    }
end

function applyPlayerCount(count, silent)
    count = math.max(1, math.min(6, tonumber(count) or 2))
    SETUP.player_count = count
    for index = 1, 6 do
        local active = index <= count
        for _, object in ipairs(getObjectsWithTag("player_slot_" .. tostring(index))) do
            local meta = decodeNotes(object.getGMNotes()) or {}
            local home, rotation = meta.home, meta.rotation
            if home and #home >= 3 then
                object.setPosition({home[1], active and home[2] or (-20 - index), home[3]})
            end
            if rotation and #rotation >= 3 then object.setRotation({rotation[1], rotation[2], rotation[3]}) end
            object.setLock(true)
        end
    end
    configurePlayerGrid()
    if not silent and SETUP.panel == "players" then renderPhysicalConsole() end
    if not silent then broadcastToAll("已启用 " .. tostring(count) .. " 个玩家区。", {0.35, 0.85, 0.50}) end
end

function physicalSeatCount1(object, color, alt) applyPlayerCount(1, false) end
function physicalSeatCount2(object, color, alt) applyPlayerCount(2, false) end
function physicalSeatCount3(object, color, alt) applyPlayerCount(3, false) end
function physicalSeatCount4(object, color, alt) applyPlayerCount(4, false) end
function physicalSeatCount5(object, color, alt) applyPlayerCount(5, false) end
function physicalSeatCount6(object, color, alt) applyPlayerCount(6, false) end

function setupStageTitle()
    local titles = {
        config = "1 人数与难度", character = "2 选择角色", mission = "3 登记任务技能骰",
        escape = "4 选择逃生技能", crash = "5 登记坠落技能骰", landed = "6 确认登记",
        complete = "开局完成",
    }
    return titles[SETUP.stage] or tostring(SETUP.stage)
end

function setupPhysicalSummary()
    local difficulty = SETUP_DIFFICULTIES[SETUP.difficulty] or SETUP_DIFFICULTIES[3]
    local text = setupStageTitle() .. "\n" .. tostring(SETUP.player_count) .. "人 · " .. difficulty.name .. "(" .. tostring(difficulty.stats) .. ")"
    if SETUP.stage == "character" or SETUP.stage == "escape" or SETUP.stage == "crash" then
        text = text .. " · 当前P" .. tostring(SETUP.current)
    end
    local pending = {}
    for _, skill_id in ipairs(SETUP.pending or {}) do table.insert(pending, setupSkillName(skill_id)) end
    if #pending > 0 then text = text .. "\n已登记：" .. table.concat(pending, "+") end
    if SETUP.stage == "config" or SETUP.stage == "character" or SETUP.stage == "mission" then
        text = text .. "\n当前规则页：万境之书末页 000"
    elseif SETUP.stage == "escape" or SETUP.stage == "crash" or SETUP.stage == "landed" then
        text = text .. "\n当前规则页：秘密之书背面 001"
    end
    return text
end

function renderPhysicalSetup()
    -- Only render controls needed by the current setup stage. Keeping inactive
    -- stages off the console makes every active button larger and easier to read.
    if SETUP.stage == "config" then
        local player_x = {-4.5, -2.7, -0.9, 0.9, 2.7, 4.5}
        for index = 1, 6 do
            local selected = SETUP.player_count == index
            consoleButton(tostring(index) .. "人", "physicalPlayers" .. tostring(index), player_x[index], -0.72, 120, 60,
                selected and {0.16, 0.50, 0.26, 1} or {0.18, 0.22, 0.27, 1}, "玩家人数")
        end
        local difficulty_names = {"谨慎6", "务实5", "无畏4", "莽撞3"}
        local difficulty_x = {-3.6, -1.2, 1.2, 3.6}
        for index = 1, 4 do
            local selected = SETUP.difficulty == index
            consoleButton(difficulty_names[index], "physicalDifficulty" .. tostring(index), difficulty_x[index], 0.48, 170, 60,
                selected and {0.50, 0.36, 0.12, 1} or {0.22, 0.22, 0.24, 1}, "难度 / 初始属性")
        end
        consoleButton("确认人数与难度", "physicalSetupConfirm", 0, 1.72, 330, 76, {0.18, 0.43, 0.57, 1}, "进入角色选择")
        consoleButton("重置开局", "physicalSetupRestart", 0, 2.62, 190, 58, {0.55, 0.18, 0.16, 1}, "保留当前人数难度")
        return
    end

    if SETUP.stage == "landed" then
        consoleButton("完成登记（不发放）", "physicalSetupFinish", 0, 0.12, 390, 88, {0.16, 0.52, 0.25, 1}, "只保存登记结果，不生成任何卡牌、骰子或标记")
        consoleButton("重置开局", "physicalSetupRestart", 0, 1.62, 210, 64, {0.55, 0.18, 0.16, 1}, "保留人数难度并从头开始")
        return
    end

    if SETUP.stage == "complete" then
        consoleButton("打开找牌器", "physicalShowFinder", -1.75, 0.15, 300, 82, {0.15, 0.42, 0.60, 1}, "按编号寻找卡牌")
        consoleButton("重置开局", "physicalSetupRestart", 2.10, 0.15, 220, 82, {0.55, 0.18, 0.16, 1}, "重新开始开局流程")
        return
    end

    local callbacks = {"Move", "Look", "Engage", "Help", "Take", "Overpower"}
    local colors = {
        {0.12, 0.48, 0.78, 1}, {0.48, 0.27, 0.72, 1}, {0.82, 0.42, 0.10, 1},
        {0.15, 0.56, 0.27, 1}, {0.72, 0.55, 0.10, 1}, {0.78, 0.16, 0.18, 1},
    }
    for index, skill_id in ipairs(SETUP_SKILL_ORDER) do
        local row, column = math.floor((index - 1) / 3), (index - 1) % 3
        consoleButton(setupSkillName(skill_id), "physicalSkill" .. callbacks[index], -3.6 + column * 3.6, -0.66 + row * 1.12,
            265, 70, colors[index], "选择当前步骤的技能")
    end
    if SETUP.stage == "mission" or SETUP.stage == "crash" then
        consoleButton("选择两项并继续", "physicalSetupNext", -1.45, 1.82, 300, 76, {0.15, 0.45, 0.56, 1}, "点击两个技能按钮后继续；无需投掷骰子")
        consoleButton("重置开局", "physicalSetupRestart", 2.75, 1.82, 200, 66, {0.55, 0.18, 0.16, 1}, "保留人数难度并从头开始")
    else
        consoleButton("重置开局", "physicalSetupRestart", 0, 1.82, 200, 66, {0.55, 0.18, 0.16, 1}, "保留人数难度并从头开始")
    end
end

function renderPhysicalFinder()
    -- 参考《第七大陆》的单行编号检索：大输入框 + 单一查找按钮。
    -- 不建立搜索结果列表，也不在控制台混入储备或开局操作。
    consoleInput("请输入卡牌编号", "physicalCardInput", -0.55, 0.08, 650)
    consoleButton("查找", "physicalSearchCards", 0.72, 0.08, 300, 110,
        {0.50, 0.50, 0.50, 1}, "按准确编号取出一张卡牌", 76)
end

function renderPhysicalPlayers()
    local player_x = {-0.72, 0, 0.72}
    for index = 1, 6 do
        local row, column = math.floor((index - 1) / 3), (index - 1) % 3
        consoleButton(tostring(index) .. "人", "physicalSeatCount" .. tostring(index), player_x[column + 1], 0.02 + row * 0.82,
            300, 100, SETUP.player_count == index and {0.16, 0.52, 0.28, 1} or {0.24, 0.29, 0.32, 1},
            "启用 " .. tostring(index) .. " 个玩家区", 62)
    end
end

function renderPhysicalStory()
    consoleInput("请输入故事编号", "physicalStoryInput", -0.55, -0.18, 650)
    consoleButton("读取", "physicalFindStory", 0.72, -0.18, 300, 110,
        {0.50, 0.50, 0.50, 1}, "按所选故事书读取文本", 72)
    local labels = {"万境之书", "蓝·移动", "紫·查看", "橙·接触", "绿·帮助", "黄·获取", "红·压制", "灰·离开", "秘密之书"}
    local callbacks = {"World", "Move", "Look", "Engage", "Help", "Take", "Overpower", "Depart", "Secrets"}
    local colors = {
        {0.42, 0.30, 0.14, 1}, {0.12, 0.48, 0.78, 1}, {0.48, 0.27, 0.72, 1},
        {0.82, 0.42, 0.10, 1}, {0.15, 0.56, 0.27, 1}, {0.72, 0.55, 0.10, 1},
        {0.78, 0.16, 0.18, 1}, {0.32, 0.34, 0.36, 1}, {0.20, 0.12, 0.25, 1},
    }
    for index = 1, 9 do
        local row, column = math.floor((index - 1) / 3), (index - 1) % 3
        consoleButton(labels[index], "physicalStory" .. callbacks[index], -0.76 + column * 0.76, 0.25 + row * 0.30,
            330, 82, colors[index], "选择故事书颜色；万境之书用于地点编号", 48)
    end
end

function renderPhysicalConsole(target_console)
    if not target_console then
        for _, item in ipairs(consoleObjects()) do renderPhysicalConsole(item) end
        return
    end
    local console = target_console
    if not console then return end
    ACTIVE_CONSOLE = console
    local panel = CONSOLE_PANEL[console.getGUID()] or "finder"
    console.clearButtons(); console.clearInputs()
    -- The BlockSquare behind the console is the visual panel. Do not add a
    -- full-size transparent button here: TTS may keep it on top of the real
    -- controls and swallow every click.
    -- 控制台仅保留两个明确入口。橙棕色活动标签取自第七大陆控制器的视觉风格。
    consoleButton("找牌", "physicalShowFinder", -0.75, -0.66, 330, 100,
        panel == "finder" and {0.78, 0.47, 0.20, 1} or {0.40, 0.40, 0.40, 1}, "编号找牌", 68)
    consoleButton("找故事", "physicalShowStory", 0, -0.66, 330, 100,
        panel == "story" and {0.78, 0.47, 0.20, 1} or {0.40, 0.40, 0.40, 1}, "按编号和书色读取故事", 68)
    consoleButton("玩家", "physicalShowPlayers", 0.75, -0.66, 330, 100,
        panel == "players" and {0.78, 0.47, 0.20, 1} or {0.40, 0.40, 0.40, 1}, "选择1至6名玩家", 68)
    if panel == "story" then
        renderPhysicalStory()
    elseif panel == "players" then
        renderPhysicalPlayers()
    else
        renderPhysicalFinder()
    end
    ACTIVE_CONSOLE = nil
end

function onLoad(saved_state)
    if saved_state and saved_state ~= "" then
        local ok, state = pcall(JSON.decode, saved_state)
        if ok and state then
            if state.setup then SETUP = state.setup end
        end
    end
    -- 旧存档可能停留在已删除的“开局流程”页；统一回到找牌页。
    SETUP.panel = "finder"
    Wait.frames(function()
        applyPlayerCount(SETUP.player_count or 2, true)
        ensureConsole()
        rebuildLiveCards()
        for _, object in ipairs(getObjectsWithTag("wanjing_card")) do
            applyCardRuntime(object, false)
        end
        uiSetValue("systemStatus", "就绪：在找牌器输入卡号或名称")
    end, 15)
end

function onSave() return JSON.encode({setup = SETUP}) end

function decodeNotes(raw)
    if raw == nil or raw == "" then return nil end
    local ok, value = pcall(JSON.decode, raw)
    if ok then return value end
    return nil
end

function rebuildLiveCards()
    LIVE_CARDS = {}
    for _, object in ipairs(getObjectsWithTag("wanjing_card")) do
        local meta = decodeNotes(object.getGMNotes())
        if meta and meta.id then LIVE_CARDS[tostring(meta.id)] = object end
    end
end

function configurePlayerGrid()
    local points = {}
    -- Every enabled player has six independent output snaps beside their aid.
    for _, take_pad in ipairs(getObjectsWithTag("take_pad")) do
        local meta = decodeNotes(take_pad.getGMNotes()) or {}
        if (tonumber(meta.player_index) or 1) <= (SETUP.player_count or 2) then
            for _, snap in ipairs(meta.snap_points or {}) do
                table.insert(points, {
                    position = snap.position, rotation = {0, tonumber(snap.rotation) or 180, 0},
                    rotation_snap = true, tags = {"wanjing_card"},
                })
            end
        end
    end
    -- One location-only snap below every enabled player aid.
    for _, location_zone in ipairs(getObjectsWithTag("player_location_zone")) do
        local meta = decodeNotes(location_zone.getGMNotes()) or {}
        if (tonumber(meta.player_index) or 1) <= (SETUP.player_count or 2) then
            for _, snap in ipairs(meta.snap_points or {}) do
                table.insert(points, {
                    position = snap.position, rotation = {0, tonumber(snap.rotation) or 180, 0},
                    rotation_snap = true, tags = {"location_card"},
                })
            end
        end
    end
    -- Each player aid has exactly two card snaps: Mission and Fate.
    local aids = getObjectsWithTag("player_aid")
    for _, aid in ipairs(aids) do
        local meta = decodeNotes(aid.getGMNotes()) or {}
        local player_index = tonumber(meta.player_index) or 1
        if player_index <= (SETUP.player_count or 2) then
        local bounds = aid.getBoundsNormalized()
        local angle = math.rad((tonumber(meta.facing) or 180) - 180)
        local slot_rotation = ((tonumber(meta.facing) or 180) - 90) % 360
        local aid_slots = {
            {u = 0.168, v = 0.178}, -- 使命
            {u = 0.522, v = 0.178}, -- 命运
        }
        for _, slot in ipairs(aid_slots) do
            local dx = (slot.u - 0.5) * bounds.size.x
            local dz = (0.5 - slot.v) * bounds.size.z
            local rotated_x = dx * math.cos(angle) - dz * math.sin(angle)
            local rotated_z = dx * math.sin(angle) + dz * math.cos(angle)
            table.insert(points, {
                position = {
                    bounds.center.x + rotated_x,
                    bounds.center.y + bounds.size.y * 0.60,
                    bounds.center.z + rotated_z,
                },
                rotation = {0, slot_rotation, 0}, rotation_snap = true, tags = {"wanjing_card"},
            })
        end
        end
    end
    -- Nine independent 3x3 cells for every enabled player.
    for _, player_grid in ipairs(getObjectsWithTag("player_grid")) do
        local meta = decodeNotes(player_grid.getGMNotes()) or {}
        if (tonumber(meta.player_index) or 1) <= (SETUP.player_count or 2) then
            for _, snap in ipairs(meta.snap_points or {}) do
                table.insert(points, {
                    position = snap.position, rotation = {0, tonumber(snap.rotation) or 180, 0},
                    rotation_snap = true, tags = {"wanjing_card"},
                })
            end
        end
    end
    Global.setSnapPoints(points)
end

function cardChunkId(card_id) return math.floor(tonumber(card_id) / 25) end

function expandCompactCard(row)
    if not row then return nil end
    if row.meta and row.object then return row end
    local orientation = row[16] or "portrait"
    local deck_key = tostring(row[15])
    local group = row[4] or "other"
    local face_url, width, height, back_url = row[17], row[18] or 1, row[19] or 1, row[20]
    if not face_url or not back_url then return nil end
    local meta_tags, object_tags = {}, {}
    for _, tag in ipairs(row[7] or {}) do
        table.insert(meta_tags, tag); table.insert(object_tags, tag)
    end
    local meta = {
        id = row[1], number = row[2], name = row[3], group = group, group_zh = row[5],
        card_type = row[6], tags = meta_tags, orientation = orientation,
        search = "",
        dice_slots = row[9] or {}, boost_slots = row[10] or {}, initial_reinforcement = row[11] or 0,
        directions = row[12] or {}, stories = row[13] or {},
    }
    local scale = orientation == "landscape" and 2.13 or 1.68
    local object = {
        Name = "CardCustom",
        Transform = {posX = 0, posY = 2, posZ = 0, rotX = 0, rotY = 180, rotZ = 0, scaleX = scale, scaleY = 1, scaleZ = scale},
        Nickname = tostring(row[2] or row[1]),
        Description = "", GMNotes = "", ColorDiffuse = {r = 1, g = 1, b = 1}, Locked = false,
        Grid = true, Snap = true, Autoraise = true, Sticky = true, Tooltip = true,
        Tags = object_tags, LuaScript = "", LuaScriptState = "", XmlUI = "",
        -- Landscape assets use genuinely wide 600x400 cells. SidewaysCard is
        -- only an extra ALT-view rotation and would turn these images vertical.
        CardID = row[14], SidewaysCard = false,
        CustomDeck = {[deck_key] = {
            FaceURL = face_url, BackURL = back_url, NumWidth = width, NumHeight = height,
            BackIsHidden = true, UniqueBack = false, Type = 0,
        }},
    }
    return {meta = meta, object = object}
end

function loadCardChunkById(chunk_id)
    local key = string.format("%03d", tonumber(chunk_id))
    if CARD_CHUNKS[key] then return CARD_CHUNKS[key] end
    local objects = getObjectsWithTag("card_chunk_" .. key)
    if #objects == 0 then return nil end
    CARD_CHUNKS[key] = decodeNotes(objects[1].getGMNotes()) or {}
    return CARD_CHUNKS[key]
end

function getCardSpec(card_id)
    local chunk = loadCardChunkById(cardChunkId(card_id))
    if not chunk then return nil end
    local key = tostring(tonumber(card_id))
    local row = chunk[key]
    if not row then return nil end
    if row.meta and row.object then return row end
    local expanded = expandCompactCard(row)
    chunk[key] = expanded
    return expanded
end

function spawnCardSpec(spec, player_color, position)
    if not spec or not spec.object then return nil end
    -- Always spawn a fresh object table so one numbered card can be taken repeatedly.
    local object_data = JSON.decode(JSON.encode(spec.object))
    object_data.GMNotes = JSON.encode(spec.meta)
    local target_position = position or nextTakePosition()
    local target_rotation = tonumber(target_position and target_position.rotation) or 180
    return spawnObjectData({
        data = object_data, position = target_position, rotation = {0, target_rotation, 0}, sound = true,
        callback_function = function(card)
            applyCardRuntime(card, true)
            card.highlightOn({0.2, 1, 0.35}, 2)
            rebuildLiveCards()
        end,
    })
end

function takePositionsForConsole(console)
    if not console then return {} end
    local meta = decodeNotes(console.getGMNotes()) or {}
    local positions = {}
    for _, position in ipairs(meta.output_positions or {}) do
        table.insert(positions, {
            x = position[1], y = position[2] or 3, z = position[3],
            rotation = tonumber(meta.output_rotation) or 180,
        })
    end
    return positions
end

function activeTakePositions()
    local positions = {}
    for _, take_pad in ipairs(getObjectsWithTag("take_pad")) do
        local meta = decodeNotes(take_pad.getGMNotes()) or {}
        if (tonumber(meta.player_index) or 1) <= (SETUP.player_count or 2) then
            for _, snap in ipairs(meta.snap_points or {}) do
                table.insert(positions, {
                    x = snap.position[1], y = 3, z = snap.position[3],
                    rotation = tonumber(snap.rotation) or 180,
                })
            end
        end
    end
    return positions
end

function nextTakePosition(console)
    local cards = getObjectsWithTag("wanjing_card")
    local slots = takePositionsForConsole(console)
    if #slots == 0 then slots = activeTakePositions() end
    if #slots == 0 then slots = TAKE_POSITIONS end
    for _, slot in ipairs(slots) do
        local occupied = false
        for _, card in ipairs(cards) do
            local position = card.getPosition()
            if math.abs(position.x - slot.x) < 3.2 and math.abs(position.z - slot.z) < 2.6 then
                occupied = true; break
            end
        end
        if not occupied then return slot end
    end
    return slots[1] or TAKE_POSITION
end

function takeCardById(card_id, player_color, position)
    local spec = getCardSpec(card_id)
    if not spec then
        broadcastToColor("找不到卡牌 " .. tostring(card_id), player_color, {1, 0.3, 0.3})
        return nil
    end
    uiSetValue("systemStatus", "正在载入卡牌 " .. tostring(card_id) .. "……")
    return spawnCardSpec(spec, player_color, position)
end

function onObjectSpawn(object)
    if object and object.hasTag and object.hasTag("finder_anchor") then Wait.frames(ensureConsole, 1) end
    if object and object.hasTag and object.hasTag("wanjing_card") then
        Wait.frames(function()
            applyCardRuntime(object, false)
            rebuildLiveCards()
        end, 2)
    end
end

function onObjectDrop(player_color, object)
    if not object or not object.hasTag or not object.hasTag("wanjing_card") then return end
    local pads = getObjectsWithTag("recycle_pad")
    if #pads == 0 then return end
    local target_pad = nil
    for _, pad in ipairs(pads) do
        if objectInsidePad(object, pad) then target_pad = pad; break end
    end
    if not target_pad then return end
    local guid = object.getGUID()
    if RECYCLE_PENDING[guid] then return end
    RECYCLE_SEQUENCE = RECYCLE_SEQUENCE + 1
    local ticket = RECYCLE_SEQUENCE
    RECYCLE_PENDING[guid] = {ticket = ticket, pad_guid = target_pad.getGUID()}
    Wait.time(function()
        local pending = RECYCLE_PENDING[guid]
        if not pending or pending.ticket ~= ticket then return end
        RECYCLE_PENDING[guid] = nil
        local card = getObjectFromGUID(guid)
        local current_pad = getObjectFromGUID(pending.pad_guid)
        if card and current_pad and objectInsidePad(card, current_pad) then
            recycleCard(card, player_color)
        end
    end, 2)
end

function onObjectPickUp(player_color, object)
    if not object or not object.hasTag or not object.hasTag("wanjing_card") then return end
    local guid = object.getGUID()
    if RECYCLE_PENDING[guid] then
        RECYCLE_PENDING[guid] = nil
    end
end

function objectInsidePad(object, pad)
    if not object or not pad then return false end
    local position = object.getPosition()
    local bounds = pad.getBoundsNormalized()
    return math.abs(position.x - bounds.center.x) <= bounds.size.x * 0.5
        and math.abs(position.z - bounds.center.z) <= bounds.size.z * 0.5
end

function onObjectDestroy(object)
    if object and object.hasTag and object.hasTag("wanjing_card") then
        RECYCLE_PENDING[object.getGUID()] = nil
        Wait.frames(rebuildLiveCards, 1)
    end
end

function applyCardRuntime(card, is_new_draw)
    if not card or card.type ~= "Card" then return end
    local meta = decodeNotes(card.getGMNotes())
    if not meta then return end
    -- Normalize both freshly spawned cards and cards restored from an older save.
    local target_scale = meta.orientation == "landscape" and 2.13 or 1.68
    card.setScale({target_scale, 1, target_scale})
    applyCardSlots(card, meta)
    -- Keep location artwork clean: no arrows, story labels, or other overlay buttons.
    if card.hasTag("location_card") then card.clearButtons() end
    -- Never auto-deal or auto-create components. Printed starting components
    -- are handled manually by players from the infinite supplies.
    uiSetValue("systemStatus", "已载入：" .. card.getName())
end

function cardLocalSize(card)
    local bounds, scale = card.getBoundsNormalized(), card.getScale()
    return {x = bounds.size.x / math.max(scale.x, 0.001), y = bounds.size.y / math.max(scale.y, 0.001), z = bounds.size.z / math.max(scale.z, 0.001)}
end

function slotLocalPosition(card, normalized)
    local size = cardLocalSize(card)
    -- TTS's CustomDeck card mesh is 180 degrees opposite the source image UV axes.
    return {x = (0.5 - normalized[1]) * size.x, y = size.y / 2 + 0.12, z = (normalized[2] - 0.5) * size.z}
end

function applyCardSlots(card, meta)
    local points, runtime = {}, {dice = {}, boost = {}}
    for _, slot in ipairs(meta.dice_slots or {}) do
        local position = slotLocalPosition(card, slot.position)
        table.insert(points, {position = position, rotation = {0, 0, 0}, rotation_snap = true, tags = {"challenge_die"}})
        table.insert(runtime.dice, {position = position, data = slot})
    end
    for _, slot in ipairs(meta.boost_slots or {}) do
        local position = slotLocalPosition(card, slot.position)
        table.insert(points, {position = position, rotation = {0, 0, 0}, rotation_snap = false, tags = {"reinforcement_token"}})
        table.insert(runtime.boost, {position = position, data = slot})
    end
    card.setSnapPoints(points)
    RUNTIME_SLOTS[card.getGUID()] = runtime
end

function onCardQueryChanged(player, value, id) SEARCH_QUERY[player.color] = string.lower(value or "") end

function onSearchCards(player, value, id)
    local xml_query = uiGetValue("cardQuery") or ""
    local query = string.lower(xml_query ~= "" and xml_query or SEARCH_QUERY[player.color] or "")
    SEARCH_QUERY[player.color] = query
    if query == "" then
        broadcastToColor("请输入卡牌编号。", player.color, {1, 0.75, 0.25}); return
    end
    local numeric = tonumber(query)
    if numeric then
        takeCardById(numeric, player.color, nil)
        PHYSICAL_CARD_QUERY[player.color] = ""; SEARCH_QUERY[player.color] = ""
        if SETUP.panel == "finder" then renderPhysicalConsole() end
        return
    end
    broadcastToColor("找牌器只接受准确编号，请输入数字。", player.color, {1, 0.65, 0.25})
end

function searchNextChunk(player_color)
    local task = SEARCH_TASKS[player_color]
    if not task then return end
    if task.index > #task.controllers or #task.results >= 100 then
        finishSearch(player_color, task.results); SEARCH_TASKS[player_color] = nil; return
    end
    local controller = task.controllers[task.index]
    local key = string.sub(controller.tag, 12)
    local chunk = CARD_CHUNKS[key]
    if not chunk then chunk = decodeCardChunk(controller.object); CARD_CHUNKS[key] = chunk end
    for _, spec in pairs(chunk) do
        local meta = spec.meta or {}
        if string.find(string.lower((meta.search or "") .. " " .. (meta.name or "")), task.query, 1, true) then table.insert(task.results, spec) end
    end
    task.index = task.index + 1
    Wait.frames(function() searchNextChunk(player_color) end, 1)
end

function finishSearch(player_color, results)
    table.sort(results, function(a, b) return tonumber(a.meta.id) < tonumber(b.meta.id) end)
    SEARCH_RESULTS[player_color] = results
    LAST_SEARCH_COLOR = player_color
    for index = 1, 9 do
        local item = results[index]
        uiSetValue("result_" .. tostring(index), item and ("[" .. item.meta.number .. "] " .. item.meta.name) or "—")
        uiSetAttribute("result_" .. tostring(index), "interactable", item and "true" or "false")
    end
    uiSetValue("searchCount", "找到 " .. tostring(#results) .. " 张；当前显示前9张")
    uiSetValue("systemStatus", "搜索完成")
    if SETUP.panel == "finder" then renderPhysicalConsole() end
end

function onResultClick(player, value, id)
    local index = tonumber(string.match(id or "", "%d+"))
    local pool = SEARCH_RESULTS[player.color] or SEARCH_RESULTS[LAST_SEARCH_COLOR] or {}
    local item = index and pool[index]
    if item then takeCardById(tonumber(item.meta.id), player.color, nil) end
end

function onRecycleSelected(player, value, id)
    local count = 0
    for _, object in ipairs(player.getSelectedObjects()) do
        if object.hasTag and object.hasTag("wanjing_card") then recycleCard(object, player.color); count = count + 1 end
    end
end

function recycleCard(card, player_color)
    RECYCLE_PENDING[card.getGUID()] = nil
    if card.hasTag and card.hasTag("skirm_spoiler_card") then
        local bags = getObjectsWithTag("skirm_spoiler_bag")
        if #bags > 0 then
            RUNTIME_SLOTS[card.getGUID()] = nil
            card.clearSnapPoints()
            bags[1].putObject(card)
        end
        return
    end
    collectCardPieces(card)
    RUNTIME_SLOTS[card.getGUID()] = nil
    destroyObject(card)
end

function collectCardPieces(card)
    local size = cardLocalSize(card)
    for _, object in ipairs(getObjects()) do
        if object ~= card and object.hasTag and (object.hasTag("challenge_die") or object.hasTag("reinforcement_token")) then
            local local_position = card.positionToLocal(object.getPosition())
            if math.abs(local_position.x) <= size.x * 0.62 and math.abs(local_position.z) <= size.z * 0.62 and math.abs(local_position.y) < 2.2 then
                if object.hasTag("challenge_die") then
                    local bags = getObjectsWithTag("challenge_die_bag")
                    if #bags > 0 then bags[1].putObject(object)
                    else object.setPositionSmooth(DICE_POOL, false, true) end
                else
                    -- Reinforcement supplies are infinite; consumed pieces can
                    -- simply be removed instead of being returned to a wrong color bag.
                    destroyObject(object)
                end
            end
        end
    end
end

function onMoveToReserve(player, value, id)
    local next_index = #getObjectsWithTag("in_reserve")
    for _, card in ipairs(player.getSelectedObjects()) do
        if card.hasTag and card.hasTag("wanjing_card") and not card.hasTag("location_card") then
            local column, row = next_index % 4, math.floor(next_index / 4)
            card.addTag("in_reserve")
            card.setPositionSmooth({x = 3.5 + column * 4.5, y = 2.2, z = -17.7 - row * 5.7}, false, true)
            card.setRotationSmooth({0, 180, 0}, false, true)
            next_index = next_index + 1
        end
    end
end

function setupSkillName(skill_id)
    local skill = SETUP_SKILLS[skill_id]
    return skill and skill.zh or tostring(skill_id or "—")
end

function onShowSetup(player, value, id)
    SETUP.panel = "setup"; ensureConsole(); refreshSetupUI(true)
end

function onShowFinder(player, value, id)
    SETUP.panel = "finder"; ensureConsole()
end

function onShowStory(player, value, id)
    SETUP.panel = "story"; ensureConsole()
end

function physicalShowSetup(object, player_color, alt_click) onShowSetup(physicalPlayer(player_color), nil, nil) end
function physicalShowFinder(object, player_color, alt_click)
    SETUP.panel = "finder"; CONSOLE_PANEL[object.getGUID()] = "finder"; renderPhysicalConsole(object)
end
function physicalShowStory(object, player_color, alt_click)
    SETUP.panel = "story"; CONSOLE_PANEL[object.getGUID()] = "story"; renderPhysicalConsole(object)
end
function physicalShowPlayers(object, player_color, alt_click)
    SETUP.panel = "players"; CONSOLE_PANEL[object.getGUID()] = "players"; renderPhysicalConsole(object)
end

function physicalPlayers1(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_1") end
function physicalPlayers2(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_2") end
function physicalPlayers3(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_3") end
function physicalPlayers4(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_4") end
function physicalPlayers5(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_5") end
function physicalPlayers6(object, color, alt) onSetupPlayers(physicalPlayer(color), nil, "setup_players_6") end
function physicalDifficulty1(object, color, alt) onSetupDifficulty(physicalPlayer(color), nil, "setup_difficulty_1") end
function physicalDifficulty2(object, color, alt) onSetupDifficulty(physicalPlayer(color), nil, "setup_difficulty_2") end
function physicalDifficulty3(object, color, alt) onSetupDifficulty(physicalPlayer(color), nil, "setup_difficulty_3") end
function physicalDifficulty4(object, color, alt) onSetupDifficulty(physicalPlayer(color), nil, "setup_difficulty_4") end
function physicalSetupConfirm(object, color, alt) onSetupConfirm(physicalPlayer(color), nil, nil) end
function physicalSetupNext(object, color, alt) onSetupNext(physicalPlayer(color), nil, nil) end
function physicalSetupFinish(object, color, alt) onSetupFinish(physicalPlayer(color), nil, nil) end
function physicalSetupRestart(object, color, alt) onSetupRestart(physicalPlayer(color), nil, nil) end
function physicalSkillMove(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_move") end
function physicalSkillLook(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_look") end
function physicalSkillEngage(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_engage") end
function physicalSkillHelp(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_help") end
function physicalSkillTake(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_take") end
function physicalSkillOverpower(object, color, alt) onSetupSkill(physicalPlayer(color), nil, "setup_overpower") end

function physicalCardInput(object, player_color, value, selected)
    local color = physicalColor(player_color)
    local console_key = object and object.getGUID() or color
    local query = value or ""
    local submit = string.sub(query, -1) == "\n"
    if submit then query = string.gsub(query, "[\r\n]+$", "") end
    PHYSICAL_CARD_QUERY[console_key] = query; SEARCH_QUERY[color] = string.lower(query)
    if submit and query ~= "" then
        Wait.frames(function() physicalSearchCards(object, color, false) end, 1)
    end
end
function physicalSearchCards(object, player_color, alt_click)
    local color = physicalColor(player_color)
    local console_key = object and object.getGUID() or color
    local query = string.lower(PHYSICAL_CARD_QUERY[console_key] or SEARCH_QUERY[color] or "")
    SEARCH_QUERY[color] = query
    if query == "" then
        broadcastToColor("请输入卡牌编号。", color, {1, 0.75, 0.25}); return
    end
    local numeric = tonumber(query)
    if not numeric then
        broadcastToColor("找牌器只接受准确编号，请输入数字。", color, {1, 0.65, 0.25}); return
    end
    takeCardById(numeric, color, nextTakePosition(object))
    PHYSICAL_CARD_QUERY[console_key] = ""; SEARCH_QUERY[color] = ""
    renderPhysicalConsole(object)
end
function physicalRecycle(object, player_color, alt_click) onRecycleSelected(physicalPlayer(player_color), nil, nil) end
function physicalReserve(object, player_color, alt_click) onMoveToReserve(physicalPlayer(player_color), nil, nil) end
function physicalResult1(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_1") end
function physicalResult2(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_2") end
function physicalResult3(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_3") end
function physicalResult4(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_4") end
function physicalResult5(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_5") end
function physicalResult6(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_6") end
function physicalResult7(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_7") end
function physicalResult8(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_8") end
function physicalResult9(object, color, alt) onResultClick(physicalPlayer(color), nil, "result_9") end

function onSetupPlayers(player, value, id)
    if SETUP.stage ~= "config" then return end
    SETUP.player_count = tonumber(string.match(id or "", "(%d+)$")) or 1
    refreshSetupUI()
end

function onSetupDifficulty(player, value, id)
    if SETUP.stage ~= "config" then return end
    SETUP.difficulty = tonumber(string.match(id or "", "(%d+)$")) or 3
    refreshSetupUI()
end

function onSetupConfirm(player, value, id)
    if SETUP.stage ~= "config" then return end
    SETUP.players = {}; SETUP.current = 1; SETUP.mission = {}; SETUP.pending = {}
    SETUP.stage = "character"
    refreshSetupUI()
end

function setupCharacterTaken(skill_id)
    for _, record in ipairs(SETUP.players or {}) do if record.character == skill_id then return true end end
    return false
end

function setupCanChooseEscape(skill_id)
    local current = (SETUP.players or {})[SETUP.current]
    if not current or current.character == skill_id then return false end
    local used = {}
    for index = 1, SETUP.current - 1 do used[SETUP.players[index].escape] = true end
    if used[skill_id] then return false end
    used[skill_id] = true
    return setupHasEscapeAssignment(SETUP.current + 1, used)
end

function setupHasEscapeAssignment(player_index, used)
    if player_index > #(SETUP.players or {}) then return true end
    local record = SETUP.players[player_index]
    for _, skill_id in ipairs(SETUP_SKILL_ORDER) do
        if skill_id ~= record.character and not used[skill_id] then
            local next_used = {}
            for key, enabled in pairs(used) do next_used[key] = enabled end
            next_used[skill_id] = true
            if setupHasEscapeAssignment(player_index + 1, next_used) then return true end
        end
    end
    return false
end

function onSetupSkill(player, value, id)
    local skill_id = string.match(id or "", "^setup_(.+)$")
    if not SETUP_SKILLS[skill_id] then return end
    if SETUP.stage == "character" then
        if setupCharacterTaken(skill_id) then
            broadcastToColor("这个角色已被选择。", player.color, {1, 0.55, 0.25}); return
        end
        table.insert(SETUP.players, {
            number = #SETUP.players + 1, character = skill_id, escape = "", crash = {}, location = 0,
            stats = SETUP_DIFFICULTIES[SETUP.difficulty].stats, boost = 2,
        })
        SETUP.current = #SETUP.players + 1
        if #SETUP.players >= SETUP.player_count then
            -- Character cards are the only automatic opening placement.
            -- Map cards, 001, and all dice remain manual player actions.
            SETUP.stage = "landed"; SETUP.current = 1; SETUP.pending = {}
        end
    elseif SETUP.stage == "mission" or SETUP.stage == "crash" then
        if #SETUP.pending < 2 then
            table.insert(SETUP.pending, skill_id)
            broadcastToColor("已选择第 " .. tostring(#SETUP.pending) .. " 项技能：" .. setupSkillName(skill_id) .. "（无需投掷骰子）", player.color, {0.55, 0.9, 1})
        else
            broadcastToColor("本步骤已选择两项技能：" .. setupSkillName(SETUP.pending[1]) .. " + " .. setupSkillName(SETUP.pending[2]), player.color, {0.55, 0.9, 1})
        end
    elseif SETUP.stage == "escape" then
        if not setupCanChooseEscape(skill_id) then
            broadcastToColor("该逃生技能与角色冲突、已被占用，或会使后续玩家无合法选择。", player.color, {1, 0.55, 0.25}); return
        end
        SETUP.players[SETUP.current].escape = skill_id
        SETUP.current = SETUP.current + 1
        if SETUP.current > #SETUP.players then
            SETUP.stage = "crash"; SETUP.current = 1; SETUP.pending = {}
        end
    end
    refreshSetupUI()
end

function setupCrashLocation(first, second)
    return CRASH_LOCATIONS[first .. "|" .. second] or CRASH_LOCATIONS[second .. "|" .. first] or 0
end

function onSetupNext(player, value, id)
    if SETUP.stage == "mission" then
        if #SETUP.pending ~= 2 then
            broadcastToColor("请选择两个技能按钮后继续；本流程无需投掷技能骰。", player.color, {1, 0.7, 0.2}); return
        end
        SETUP.mission = {SETUP.pending[1], SETUP.pending[2]}
        SETUP.pending = {}; SETUP.stage = "escape"; SETUP.current = 1
    elseif SETUP.stage == "crash" then
        if #SETUP.pending ~= 2 then
            broadcastToColor("请选择两个技能按钮后继续；本流程无需投掷技能骰。", player.color, {1, 0.7, 0.2}); return
        end
        local record = SETUP.players[SETUP.current]
        record.crash = {SETUP.pending[1], SETUP.pending[2]}
        record.location = setupCrashLocation(SETUP.pending[1], SETUP.pending[2])
        SETUP.players[SETUP.current] = record
        SETUP.pending = {}; SETUP.current = SETUP.current + 1
        if SETUP.current > #SETUP.players then SETUP.stage = "landed"; SETUP.current = 1 end
    else
        broadcastToColor("当前步骤直接点击对应选项即可。", player.color, {0.7, 0.85, 1})
    end
    refreshSetupUI()
end

function onSetupRestart(player, value, id)
    local count, difficulty = SETUP.player_count, SETUP.difficulty
    SETUP = {stage = "config", panel = "setup", player_count = count, difficulty = difficulty, players = {}, current = 1, mission = {}, pending = {}}
    ensureConsole(); refreshSetupUI(true)
end

function setupPlaceCard(card_id, position, extra_tag)
    -- Automatic setup dealing is intentionally disabled. Cards are only
    -- created after a player explicitly uses the numbered finder.
    return nil
end

function setupChallengePool(amount)
    -- Automatic dice distribution is intentionally disabled.
    return nil
end

function onSetupFinish(player, value, id)
    if SETUP.stage ~= "landed" then
        broadcastToColor("请先完成所有玩家的角色选择。", player.color, {1, 0.6, 0.25}); return
    end
    SETUP.stage = "complete"; SETUP.panel = "finder"
    ensureConsole(); refreshSetupUI()
    local opening = WORLD_BOOK_LOCATIONS[0]
    broadcastToAll("开局登记完成：没有发放任何卡牌、骰子或标记，请玩家全部手动处理。\n\n" .. opening.title .. "\n" .. opening.body, {0.35, 1, 0.5})
end

function refreshSetupUI(suppress_physical)
    local difficulty = SETUP_DIFFICULTIES[SETUP.difficulty] or SETUP_DIFFICULTIES[3]
    uiSetValue("setupConfig", "当前：" .. tostring(SETUP.player_count) .. " 人 · " .. difficulty.name .. "（" .. tostring(difficulty.stats) .. "）")
    local stage_titles = {
        config = "步骤 1：人数与难度", character = "步骤 2：选择角色", mission = "步骤 3：首位玩家任务技能",
        escape = "步骤 4：选择逃生技能", crash = "步骤 5：坠落技能骰", landed = "步骤 6：确认登记",
        complete = "开局已完成",
    }
    local prompts = {
        config = "选择玩家人数与难度，然后确认。",
        character = "玩家 " .. tostring(SETUP.current) .. "：只登记未被占用的角色；不发放角色牌或强化标记。",
        mission = "首位玩家直接点击两个技能按钮（允许相同），然后确认本步骤；无需投掷骰子。",
        escape = "玩家 " .. tostring(SETUP.current) .. "：选择不同于角色、且未被前一位玩家占用的逃生技能。",
        crash = "玩家 " .. tostring(SETUP.current) .. "：直接点击两个技能按钮，再确认进入坠落地点；无需投掷骰子。",
        landed = "角色已登记。点击完成只保存结果，不发放任何物件。",
        complete = "开局登记完成；所有卡牌、骰子和标记由玩家手动取用。",
    }
    uiSetValue("setupStage", stage_titles[SETUP.stage] or SETUP.stage)
    uiSetValue("setupPrompt", prompts[SETUP.stage] or "")
    local pending_names = {}
    for _, skill_id in ipairs(SETUP.pending or {}) do table.insert(pending_names, setupSkillName(skill_id)) end
    uiSetValue("setupPending", #pending_names > 0 and ("本次骰面：" .. table.concat(pending_names, " + ")) or "等待选择 / 骰面结果")
    local summary = {}
    if #(SETUP.mission or {}) > 0 then table.insert(summary, "首位玩家任务技能：" .. setupSkillName(SETUP.mission[1]) .. " + " .. setupSkillName(SETUP.mission[2])) end
    for index, record in ipairs(SETUP.players or {}) do
        local text = "P" .. tostring(index) .. " " .. SETUP_SKILLS[record.character].character .. "·" .. setupSkillName(record.character)
        if record.escape and record.escape ~= "" then text = text .. "｜逃生 " .. setupSkillName(record.escape) end
        if record.crash and #record.crash == 2 then text = text .. "｜骰面 " .. setupSkillName(record.crash[1]) .. "+" .. setupSkillName(record.crash[2]) .. " → 地点 " .. string.format("%04d", record.location or 0) end
        table.insert(summary, text)
    end
    uiSetValue("setupSummary", #summary > 0 and table.concat(summary, "\n") or "尚未创建远征队。")
    for _, skill_id in ipairs(SETUP_SKILL_ORDER) do
        local enabled = SETUP.stage ~= "config" and SETUP.stage ~= "landed" and SETUP.stage ~= "complete"
        if SETUP.stage == "character" and setupCharacterTaken(skill_id) then enabled = false end
        if SETUP.stage == "escape" and not setupCanChooseEscape(skill_id) then enabled = false end
        uiSetAttribute("setup_" .. skill_id, "interactable", enabled and "true" or "false")
    end
    if SETUP.panel == "setup" and not suppress_physical then renderPhysicalConsole() end
end

function storyChunkTag(book, entry)
    return "story_chunk_" .. tostring(book) .. "_" .. string.format("%02d", math.floor((tonumber(entry) or 0) / 100))
end

function loadStoryChunk(book, entry)
    local tag = storyChunkTag(book, entry)
    if STORY_CHUNKS[tag] then return STORY_CHUNKS[tag] end
    local objects = getObjectsWithTag(tag)
    if #objects == 0 then return nil end
    local payload = decodeNotes(objects[1].getGMNotes()) or {}
    local raw = payload.entries or {}
    local expanded = {}
    for uid, row in pairs(raw) do
        expanded[uid] = {
            uid = uid, book = book, book_title = payload.title or book,
            entry = row[1], heading = "", text = row[2], result = "", cost = row[3],
            direction = row[4] or "", occurrence = row[5] or 1, heading = row[6] or "",
        }
    end
    STORY_LOOKUPS[tag] = payload.lookup or {}
    STORY_CHUNKS[tag] = expanded
    return STORY_CHUNKS[tag]
end

function storyFromUid(uid)
    local book, entry = string.match(uid or "", "^story:([^:]+):(%d+)")
    if not book then return nil end
    local chunk = loadStoryChunk(book, tonumber(entry))
    return chunk and chunk[uid] or nil
end

local STORY_BOOK_BUTTONS = {
    story_world = {book = "world", label = "万境之书（地点书）"},
    story_move = {book = "move", label = "蓝色·移动故事书"},
    story_look = {book = "look", label = "紫色·查看故事书"},
    story_engage = {book = "engage", label = "橙色·接触故事书"},
    story_help = {book = "help", label = "绿色·帮助故事书"},
    story_take = {book = "take", label = "黄色·获取故事书"},
    story_overpower = {book = "overpower", label = "红色·压制故事书"},
    story_depart = {book = "depart", label = "灰色·离开故事书"},
    story_secrets = {book = "secrets", label = "秘密之术"},
}

local BOOK_COVER_LABELS = {
    world = "万境之书（地点书）", secrets = "秘密之书 / 秘密之术",
    move = "蓝色·移动故事书", look = "紫色·查看故事书", engage = "橙色·接触故事书",
    help = "绿色·帮助故事书", take = "黄色·获取故事书", overpower = "红色·压制故事书",
    depart = "灰色·离开故事书",
}

function selectBookFromCover(params)
    local player_color = params and params.player_color or "White"
    local book = params and params.book or "move"
    if not BOOK_COVER_LABELS[book] then return end
    STORY_BOOK[player_color] = book
    SETUP.panel = "story"
    ensureConsole()
    uiSetValue("storyBookSelected", "当前选择：" .. BOOK_COVER_LABELS[book])
    broadcastToColor("已从桌面书架选择：" .. BOOK_COVER_LABELS[book], player_color, {0.75, 0.85, 1})
end

function onStoryQueryChanged(player, value, id) STORY_QUERY[player.color] = string.lower(value or "") end
function onStoryBookButton(player, value, id)
    local selected = STORY_BOOK_BUTTONS[id] or STORY_BOOK_BUTTONS.story_move
    STORY_BOOK[player.color] = selected.book
    uiSetValue("storyBookSelected", "当前选择：" .. selected.label)
    broadcastToColor("故事书已选择：" .. selected.label, player.color, {0.75, 0.85, 1})
end

function onFindStory(player, value, id)
    local xml_query = uiGetValue("storyQuery") or ""
    local query = xml_query ~= "" and xml_query or STORY_QUERY[player.color] or ""
    STORY_QUERY[player.color] = query
    local entry = tonumber(query)
    if not entry then
        broadcastToColor("请输入故事编号，然后选择故事书颜色或“秘密之术”。", player.color, {1, 0.7, 0.2})
        return
    end
    local book = STORY_BOOK[player.color] or "move"
    if book == "world" then
        local location = WORLD_BOOK_LOCATIONS[entry]
        if location then
            broadcastToColor(location.title .. "\n\n" .. location.body, player.color, {0.94, 0.84, 0.62})
        elseif entry >= 2 then
            local spec = getCardSpec(entry)
            if spec then
                takeCardById(entry, player.color, nil)
                broadcastToColor("万境之书地点 " .. string.format("%04d", entry) .. "：已从对应地点牌数据取牌。", player.color, {0.75, 0.85, 1})
            else
                broadcastToColor("万境之书中没有找到地点 " .. string.format("%04d", entry) .. "。", player.color, {1, 0.55, 0.25})
            end
        end
        return
    end
    local chunk = loadStoryChunk(book, entry) or {}
    local tag = storyChunkTag(book, entry)
    local selected = (STORY_LOOKUPS[tag] or {})[tostring(entry)]
    if type(selected) == "string" then selected = {selected} end
    if type(selected) ~= "table" or #selected == 0 then
        broadcastToColor("没有找到故事文本。", player.color, {1, 0.55, 0.25})
        return
    end
    if #selected == 1 and chunk[selected[1]] then
        openStory(player.color, selected[1])
    else
        openStories(player.color, selected, chunk)
    end
end

function storyHeading(story)
    local heading = (story.book_title or story.book or "故事书") .. "  " .. tostring(story.entry or "")
    if story.direction and story.direction ~= "" then heading = heading .. "｜方向 " .. tostring(story.direction) end
    if tonumber(story.occurrence or 1) > 1 then heading = heading .. "｜分支 " .. tostring(story.occurrence) end
    if story.heading and story.heading ~= "" then heading = heading .. "｜" .. story.heading end
    return heading
end

function storyBody(story)
    local body = story.text or ""
    if story.result and story.result ~= "" and not string.find(body, story.result, 1, true) then body = body .. "\n\n结果：" .. story.result end
    if story.cost then body = "花费：" .. tostring(story.cost) .. "\n\n" .. body end
    return body
end

function openStory(player_color, uid)
    local story = storyFromUid(uid)
    if not story then broadcastToColor("故事数据不存在：" .. tostring(uid), player_color, {1, 0.3, 0.3}); return end
    local heading = storyHeading(story)
    local body = storyBody(story)
    uiSetValue("storyTitle", heading); uiSetValue("storyText", body); uiSetValue("storyUid", uid)
    uiSetAttribute("storyPanel", "visibility", player_color); uiSetAttribute("storyPanel", "active", "true"); uiShow("storyPanel")
    broadcastToColor(heading .. "\n\n" .. body, player_color, {0.94, 0.84, 0.62})
end

function openStories(player_color, uids, chunk)
    local stories = {}
    for _, uid in ipairs(uids or {}) do
        if chunk[uid] then table.insert(stories, chunk[uid]) end
    end
    table.sort(stories, function(a, b)
        return tonumber(a.occurrence or 1) < tonumber(b.occurrence or 1)
    end)
    if #stories == 0 then
        broadcastToColor("没有找到故事文本。", player_color, {1, 0.55, 0.25})
        return
    end
    local title = (stories[1].book_title or stories[1].book or "故事书") .. "  " .. tostring(stories[1].entry or "")
    local sections = {}
    for _, story in ipairs(stories) do
        local label = "分支 " .. tostring(story.occurrence or 1)
        if story.direction and story.direction ~= "" then label = label .. "｜方向 " .. tostring(story.direction) end
        table.insert(sections, "【" .. label .. "】\n" .. storyBody(story))
    end
    local body = table.concat(sections, "\n\n────────\n\n")
    uiSetValue("storyTitle", title); uiSetValue("storyText", body); uiSetValue("storyUid", table.concat(uids, ","))
    uiSetAttribute("storyPanel", "visibility", player_color); uiSetAttribute("storyPanel", "active", "true"); uiShow("storyPanel")
    broadcastToColor(title .. "\n\n" .. body, player_color, {0.94, 0.84, 0.62})
end

function physicalStoryInput(object, player_color, value, selected)
    local color = physicalColor(player_color)
    PHYSICAL_STORY_QUERY[color] = value or ""; STORY_QUERY[color] = value or ""
end
function physicalFindStory(object, player_color, alt_click)
    local color = physicalColor(player_color)
    STORY_QUERY[color] = PHYSICAL_STORY_QUERY[color] or STORY_QUERY[color] or ""
    onFindStory(physicalPlayer(color), nil, nil)
end
function physicalStoryWorld(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_world") end
function physicalStoryMove(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_move") end
function physicalStoryLook(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_look") end
function physicalStoryEngage(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_engage") end
function physicalStoryHelp(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_help") end
function physicalStoryTake(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_take") end
function physicalStoryOverpower(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_overpower") end
function physicalStoryDepart(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_depart") end
function physicalStorySecrets(object, color, alt) onStoryBookButton(physicalPlayer(color), nil, "story_secrets") end

function onCloseStory(player, value, id) uiHide("storyPanel"); uiSetAttribute("storyPanel", "active", "false") end
function onRebuildIndex(player, value, id) CARD_CHUNKS = {}; STORY_CHUNKS = {}; STORY_LOOKUPS = {}; rebuildLiveCards(); uiSetValue("systemStatus", "懒加载缓存已清空") end
 