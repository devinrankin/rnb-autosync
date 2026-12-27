-- Run & Bun auto-sync, mGBA side (needs mGBA 0.10 or newer)
--
-- Runs your existing Run & Bun export script about once a second and offers the
-- result to the browser userscript on http://127.0.0.1:8765. It only reads the
-- game, and only programs on this computer can connect to it.
--
-- Load your usual export script first, then this one
-- (Tools > Scripting > File > Load script).
-- If your export script sits in the same folder under one of the names below,
-- loading this file alone is enough.

local PORT = 8765 -- if you change this, change PORT in the userscript too
local SCAN_FRAMES = 60 -- how often to look for changes (60 frames = 1 second)
local EXPORT_SCRIPTS = { "runandbun", "runandbun-exporter", "runandbun_script_imports" }

local CLIENT_TIMEOUT = 180 -- frames before a stalled connection is dropped
local RETRY_FRAMES = 300 -- frames between attempts to open the port

-- Loading the script twice replaces the first copy.
if RBSYNC and RBSYNC.stop then
	RBSYNC.stop()
end
RBSYNC = {}

local session = os.time()
local revision = 0
local current = nil -- last export that was seen twice in a row
local currentParty = 0
local previous = nil
local frame = 0
local server = nil
local retryAt = 0
local clients = {}
local lastProblem = nil

local function problem(message)
	if message ~= lastProblem then
		lastProblem = message
		if message then
			console:warn("[sync] " .. message)
		end
	end
end

local function findExporter()
	if type(printPartyStatus) == "function" then
		return true
	end
	for _, name in ipairs(EXPORT_SCRIPTS) do
		local ok, err = pcall(require, name)
		if type(printPartyStatus) == "function" then
			console:log("[sync] Using " .. name .. ".lua")
			return true
		end
		if not ok and not tostring(err):find("not found", 1, true) then
			console:warn("[sync] " .. name .. ".lua failed to load: " .. tostring(err))
		end
	end
	return false
end

-- Stands in for the text window that the export script normally prints to.
local function captureExport()
	local parts = {}
	local buffer = setmetatable({
		print = function(_, text) parts[#parts + 1] = text end,
		clear = function() parts = {} end,
	}, { __index = function() return function() end end })
	printPartyStatus(buffer)

	local party = 0
	if type(getParty) == "function" then
		for _, mon in ipairs(getParty()) do
			if mon.species ~= 0 then
				party = party + 1
			end
		end
	end
	return table.concat(parts), party
end

local function scan()
	if type(printPartyStatus) ~= "function" then
		problem("No export script found yet. Load your usual Run & Bun export script too.")
		return
	end
	local ok, text, party = pcall(captureExport)
	if not ok then
		problem("The export script hit an error: " .. tostring(text))
		previous = nil
		return
	end
	problem(nil)
	-- Two matching scans in a row means we didn't catch the game mid-write.
	local key = party .. "\n" .. text
	if key == previous and (text ~= current or party ~= currentParty) then
		current = text
		currentParty = party
		revision = revision + 1
	end
	previous = key
end

local function response(status, body)
	return "HTTP/1.1 " .. status .. "\r\n"
		.. "Content-Type: text/plain; charset=utf-8\r\n"
		.. "Content-Length: " .. #body .. "\r\n"
		.. "Cache-Control: no-store\r\n"
		.. "Connection: close\r\n\r\n" .. body
end

local function answer(request)
	local path = request:match("^GET (%S+)")
	if not path or not path:find("^/team") then
		return response("404 Not Found", "")
	end
	if not current then
		return response("503 Service Unavailable", "not ready")
	end
	local id = session .. "-" .. revision
	if path:match("[?&]rev=([%w%-]+)") == id then
		return "HTTP/1.1 204 No Content\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
	end
	return response("200 OK", "RBSYNC " .. id .. " " .. currentParty .. "\n" .. current)
end

-- Returns true when the connection is finished with.
local function serve(client)
	if frame - client.since > CLIENT_TIMEOUT then
		return true
	end
	if not client.out then
		local ready, err = client.sock:hasdata()
		if err then
			return true
		end
		if not ready then
			return false
		end
		local data = client.sock:receive(4096)
		if not data then
			return true
		end
		client.request = client.request .. data
		if #client.request > 16384 then
			return true
		end
		if not client.request:find("\r\n\r\n", 1, true) then
			return false
		end
		client.out = answer(client.request)
	end
	local sent = client.sock:send(client.out:sub(1, 16384))
	if sent and sent > 0 then
		client.out = client.out:sub(sent + 1)
	end
	return #client.out == 0
end

local function openServer()
	local sock, err = socket.bind("127.0.0.1", PORT)
	local ok = sock
	if sock then
		ok, err = sock:listen(8)
	end
	if not ok then
		problem("Can't open port " .. PORT .. " (" .. tostring(err) .. "). Is another mGBA running this script?")
		return
	end
	server = sock
	console:log("[sync] Ready. Open the calculator in your browser.")
end

local function onFrame()
	frame = frame + 1
	if not server then
		if frame >= retryAt then
			retryAt = frame + RETRY_FRAMES
			openServer()
		end
	elseif server:hasdata() then
		local sock = server:accept()
		if sock then
			clients[#clients + 1] = { sock = sock, since = frame, request = "" }
		end
	end

	local closed = false
	for i = #clients, 1, -1 do
		local ok, done = pcall(serve, clients[i])
		if not ok or done then
			clients[i].sock:close()
			table.remove(clients, i)
			closed = true
		end
	end
	if closed then
		-- mGBA closes a socket a second time when Lua frees it. Freeing it right
		-- away keeps that from hitting a newer socket that reused its number.
		collectgarbage()
	end

	if frame % SCAN_FRAMES == 0 then
		scan()
	end
end

local callback = callbacks:add("frame", onFrame)

function RBSYNC.stop()
	callbacks:remove(callback)
	for _, client in ipairs(clients) do
		client.sock:close()
	end
	clients = {}
	if server then
		server:close()
		server = nil
	end
	collectgarbage()
end

if findExporter() then
	console:log("[sync] Auto-sync is running.")
else
	console:log("[sync] Now load your usual Run & Bun export script as well.")
end
