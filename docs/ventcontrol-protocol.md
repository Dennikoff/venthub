# VentControl Wi‑Fi module — protocol notes

Reverse‑engineered 2026‑12‑13 from traffic of the official VentControl iOS app
(ELECTROTEST ENGINEERING), module in access‑point mode. Raw capture: `~/Desktop/vent.pcap`.

## Hardware
- Wi‑Fi module "VentControl" (ESP, MAC prefix `e8:68:e7` = Espressif), wired to the unit's controller via twisted pair (RS‑485).
- AP mode: SSID `VentControl`, open, channel 1, module IP `192.168.4.1`, client gets `192.168.4.2`.
- Client mode: joins home Wi‑Fi via DHCP (was `192.168.1.112`). Official app finds it by scanning the subnet.
- LED: steady = ready; 1 blink/s = connecting Wi‑Fi; 2 blinks/s = no link to the controller.
- RESET button (hold until LED goes off) → factory AP mode.

## Transport
- TCP port **502**, one persistent connection. No HTTP.
- **Not Modbus TCP (no MBAP header).** Each request is:
  `8 bytes prefix (all 0x00 — presumably the "device password", empty)` + **Modbus RTU frame with CRC16**.
- Responses are plain Modbus RTU frames (no prefix). Slave address **1**.
- Standard Modbus TCP requests get no reply at all (timeout).
- Occasional request timeouts happen (seen once after ~45 s of polling every 4 s) — client needs timeout + reconnect/retry.
- **Verified 2026‑12‑13 from a Mac (client mode, 192.168.1.112):** read status and start command (hold 6 = 1) work without the official app;
  start sequence observed: state 1 with 40 s countdown (heater output 255 for the last ~10 s), then state 3 with fan output 127 @ 50 %.

Example (read holding 1..6):
```
>  00 00 00 00 00 00 00 00 | 01 03 00 01 00 06 94 08
<  01 03 0c 0032 0029 0000 0064 0000 0000 e5 91
```

## Polling done by the app (~every 0.5 s, cyclic)
- `FC03 addr 1, count 6`  — settings
- `FC03 addr 48, count 8` — unknown (reg 48 increments ~once per minute — clock/counter?)
- `FC04 addr 1, count 71` — status

## Holding registers (FC03 read / FC16 write, single register)
| Reg | Meaning | Observed |
|----|----|----|
| 1 | Fan speed setpoint, % | 50 ↔ 60 per app step (step 10). Controller sets 100 during stop‑purge, then back |
| 2 | Temperature setpoint, **°C = raw − 30** | 41 = +11 °C, 42 = +12 °C (confirmed against app UI). **Controller clamps to min +10 °C**: writing 35 (+5 °C) is ACKed but reads back 40 |
| 3 | ? | 0 |
| 4 | ? (max speed?) | 100 |
| 5 | ? | 0 |
| 6 | **Command** | write `1` = start, `3` = stop. Reads back 0 |

Write example (start): `00×8 | 01 10 00 06 00 01 02 00 01 67 f6`

## Input registers (FC04, addr 1..71) — partial
| Reg | Meaning (hypothesis) | Observed |
|----|----|----|
| 4 | **State**: 0 off, 1 starting (damper opening), 3 running, 8 stopping (heater purge) | 0→1→3→8→0 |
| 5 | Start countdown, s | 40 → 0 |
| 6 | **Supply air temperature** «Т канала» (duct, after heater), °C = raw − 30 | Unit off: 29–30 → −1…0 °C ≈ outdoor (stagnant duct). Running long: 40 → +10 °C = setpoint. Not an outdoor sensor |
| 7–9 | Other temperature sensors — not connected | always 185 |
| 10 | Heater output 0..255 → official app «Нагрев электричеством: N %» | 0 / 255 toggling while running |
| 11 | Fan output 0..255 | 127 @50 %, 153 @60 %, 255 during purge |
| 16 | Stop purge countdown, s | 10 → 0 (255 = idle) |
| 19 | **Controller number** — official app header «(null)-14657» | 14657 (friend's unit: 4056) |
| 21 | ? (damper / heater power) | 255 while starting, 32 running |
| 25 | Status bitmask | 40960/41472/41540/41028 … |
| 32 | Some countdown | 180 → … |
| 41..70 | alarm archive (see below) | 0xFFFF = empty |

## Controller clock (holding 48..55)
BCD‑encoded (e.g. `0x20` = 20). Confirmed 2026‑12‑13 against real time.

| Reg | Meaning |
|----|----|
| 48 | minutes (BCD) |
| 49 | hours (BCD) |
| 50 | weekday, 1 = Mon … 7 = Sun |
| 51 | day of month (BCD) |
| 52 | month (BCD) |
| 53 | year − 2000 (BCD) |
| 54 | ? (reads 0x010A; written as its low byte 0x000A) |
| 55 | **set‑clock flag**: write 1, controller resets it to 0 |

Controller clock drifts noticeably (−6 min at 20:41, −8 min at 22:04 on 2026‑12‑13).

**Set clock** (captured from the official app, verified from our code 2026‑12‑13): one FC16 to 48, count 8:
`[min, hour, weekday, day, month, year‑2000]` in BCD (weekday 1 = Mon … 7 = Sun, plain), then `reg54 & 0xFF`, then `1`.
Example (21:04 12.11.2025, Wed): `00×8 | 01 10 0030 0008 10 0004 0021 0003 0012 0011 0025 000a 0001 533b`.

## Weekly schedule (holding 56..139)
Captured from the official app 2026‑12‑13 (`~/Desktop/vent-schedule.pcap`), decoding verified against the app UI.
- 7 days (Mon … Sun) × 6 events × 2 registers = 84 registers, day `d` slot `s` at `56 + (d*6 + s)*2`.
- The app always reads and writes the whole week as two FC03/FC16 blocks: **56 (48 regs)** and **104 (36 regs)**.
- Event register A: high byte = **value** (`0xFF` = none), low byte = **action**.
- Event register B: high byte = **minutes (BCD)**, low byte = **hours (BCD)**. `0x0506` = 06:05.

| Action | Meaning (app label) | Value |
|----|----|----|
| 0 | НЕТ (no event; value/time are left as is) | — |
| 1 | Включить установку | 0xFF |
| 2 | Выключить | 0xFF |
| 3 | Задать температуру | °C (plain, no +30 offset) |
| 4 | Установить мощность (verified 2026‑12‑13) | supply fan speed, % (e.g. 90) |
| 5 | Рециркуляция макс (sets the max recirculation limit, holding 4) | % |
| 6 | Рециркуляция мин (sets the min recirculation limit, holding 3) | % |

There is **no "schedule enabled" flag** in the controller. Our app's master switch = write all actions as 0 (times kept)
and keep the real schedule on the phone; switching on writes it back.

## Wi‑Fi settings (text commands, port 502, **no 8‑byte prefix**)
Captured from the official app 2026‑12‑13 (credentials masked; capture file should be deleted).

| Direction | Bytes | Notes |
|----|----|----|
| query | `WF?\0` | |
| reply (AP mode) | `WF,2,VentControl,,1,0,,` | mode, ssid, password, channel, encryption, device password, … |
| reply (client mode) | `WF,L` | settings locked/hidden after the first save; RESET to change |
| set client mode | `WF,1,<ssid>,<password>,0,0,,,` | **no reply**, module reboots and joins the router |
| set AP mode (remote reset) | `WF,2,VentControl,,1,0,,,` | **verified 2026‑12‑13**: accepted even while locked; module leaves the LAN and brings up the `VentControl` AP. In this AP it still answers `WF?` with `WF,L` (only a physical RESET gives the full AP reply) |

- Mode: `1` = client, `2` = access point. No escaping — commas in SSID/password are impossible.
- After the set command the official app re‑sent it a few times (it got no reply), still polling Modbus in between.
- After joining, the module got the same DHCP address as before (192.168.1.112).
- Discovery: there is no mDNS/broadcast; scan the /24 for TCP 502 and verify with a Modbus read (≈10 s for 254 hosts, 24 parallel).
- Device password field left empty in the capture; how a non‑empty one changes the 8‑byte prefix is **not verified**.

## Alarms / system status
"Статус системы" and "Архив аварий" in the official app send **no extra requests** — they are built from the
regular polling (input 1..71). The controller does keep its own archive in input 41–70 (decoded below).
No alarm was active during captures, so the alarm registers are not identified yet. Candidates: input 12, 15, 20
(0 = no alarm?), input 25 status bitmask (0xA000 idle, 0xA244 running), input 29..38 (digital inputs?).
Official app shows the current alarm in the «Статус системы» line under the dial (e.g. «Авария! Угроза замораживания
по воздуху!») and logs it every minute into «Архив аварий» with the controller time while it is active.
Other guesses: input 1 = 0x0304 (firmware 3.4?), input 18 = 1234 (default password?), input 21 = ? (89..99, not the heater %),
input 40 = 40 (damper opening time, s).

## Official register map (found 2026‑12‑13)
Electrotest Engineering «Список регистров Modbus RTU» for CON, CONP, CONPE, CONPW, AT, ATP, OP923, CONPV:
https://support.wirenboard.com/uploads/short-url/m9RiJTkkHuyXkAb8nEnDCbAkXtj.pdf — matches everything captured above.
Our unit: input 1 = 0x0304 → type 4 = **CON**, table v3; input 2 = 3 (electric smooth + stages); input 3 = 16 → fw 1.6.
Corrections to the guesses above (the app code follows the official map, see `mobile/src/devices/ventcontrol/protocol.ts`):
- input 4 state: 0 off, 1 warm‑up, 2–7 running modes (3 = electric heating), 8 purge, 9 recuperator defrost,
  **10–32 alarms** (11 = «Угроза замораживания по воздуху», 23 filter, 25 fire, 26 heater protection, …), 27 «demo ended».
- holding 6: 1 start with warm‑up, 2 start skipping warm‑up, **3 stop or leave the alarm state**, 4 stop + reboot (needs 0x17 in 140).
- holding 3/4 = min/max recirculation % (not "max speed"); input 27 = min supply speed (20 %); input 17 = max setpoint.
- input 10/11/12 = 0–10 V outputs Y1..Y4, roles in 13/14/15 (ours: Y1 = electric, Y2 = supply speed).
- input 21 = electric heater PWM, 22–24 phase current ADC (A = v/25.4; 0xFFFF on our unit = no sensors),
  25 bit field (bit 12 filter alarm, bit 11 pump alarm, bit 2 damper relay, bit 9 heater contactor, bit 13 timer).
- The doc marks holding 0x2F–0x8B as "panel only"; the Wi‑Fi module uses 48–55 (clock) and 56–139 (schedule) there.

Our unit has no recirculation damper: input 37 (recirculation type) = 1 «Нет», so actions 5/6 have no effect on it; the app hides them.

## Heater power and airflow
- Input 28 = heater stage powers in kW (low byte stage 1 smooth, high byte stage 2), input 30 = stages 3/4.
  Our unit: 0x0101 → 1 kW + 1 kW. Stage 1 follows the 0–10 V output assigned to «Электричество» (ours Y1)
  while the contactor (flag bit 9) is on; stages 2–4 are relays (flag bits 3–5).
- The output is driven in on/off pulses (0 ↔ 255 every few seconds), so the instantaneous value is 0 or 100 %.
  The app shows a 60 s time‑weighted average. Measured 2026‑12‑13 at supply 10 °C / setpoint 10 °C: 25 % ≈ 0.25 kW.
- The controller has **no airflow measurement**. The app estimates airflow as rated airflow at 100 % (entered by the
  user from the unit's passport) × fan output %.

## Controller alarm archive (input 41–70) — decoded 2026‑12‑14
10 entries × 3 registers, newest appended, 0xFFFF = empty. Entry:
- reg A: high byte = hour (BCD), low byte = archive code = **state code − 12** (14 → state 26 «Защита калорифера»)
- reg B: high byte = day (BCD), low byte = minute (BCD)
- reg C: high byte = year − 2000 (BCD), low byte = month (BCD)
Example: `14, 0x1414, 0x2612` → «Защита калорифера» 14.12.2026 00:14.
(Only code 14 observed so far; the −12 offset is inferred from it.)

## Engineering menu over Wi‑Fi (official app hidden panel)
The app sends `00×8 | 'IM' | key` (key 0xFF = none, 0xFE/0xFD/0xFB… = buttons, active‑low) and gets a 95‑byte frame
`01 04 5A | 90 bytes | CRC` = the controller's panel screen (text + values + clock). While this panel is open the module
answers every other request with `00 46 80 42` (busy) — even `WF?`. Menu layout: see `controller-engineering-menu.md`.

### Panel frame format (decoded 2026‑12‑14 from vent-now / vent-service captures)
- Payload = 45 big‑endian words with swapped bytes: swap each byte pair first.
- After swapping: bytes 0–31 and 42–89 = 80 characters = 4 lines × 20 (HD44780 Cyrillic ROM: 0xA0.. = Б Г Ё Ж …,
  Latin look‑alikes for А В Е К М Н О Р С Т Х), 0x04 = «°», 0x05 = «:», 0x80 = blank. Bytes 32–41 = status block (clock).
- Key byte = held buttons, active‑low: bit0 0xFE (purpose unknown; tap and ~2 s hold did nothing visible), bit1 0xFD OK/+ (on «Выключено»: the 2nd OK press opens the menu),
  bit2 0xFB Back/− («Применить настр. и выйти из меню?»), bit3 0xF7 up (main screen: setpoint +; menu: previous),
  bit4 0xEF down (main screen: setpoint −; menu: next). OK/Back on the main screen = supply fan ±.
  Menu entry: unit off, hold OK (confirmed by the owner 2026‑12‑14).
- The official app sends the held state ~10×/s while the finger is down, so a network stall extends the hold and the
  controller auto‑repeats. VentHub sends a tap as one held frame followed by 0xFF.
- Modbus is free again ~250 ms after the last IM frame.
- Status byte (swapped body byte 32): bit 1 = panel awake (backlight), bit 0 = key click, bit 3 seen while the unit runs
  (0x18 asleep / 0x1A awake when running; 0x10 / 0x12 when off).
- The panel falls asleep **10 s** after the last press (measured 3× live: 10.05–10.19 s). A press on a sleeping panel
  only wakes it (verified: setpoint unchanged). VentHub wakes it first and waits for the awake bit, and does not press
  during the last second before the timeout.
- Verified live 2026‑12‑14: one held frame followed by 0xFF = exactly one step (▲ setpoint 10 → 11, ▼ 11 → 10).
- VentHub (since 2026‑12‑14) sends panel frames only on presses (+ two screen re‑reads at 0.4 s / 1.6 s and a
  "Refresh" button), not continuously. Between presses the module is free, so after every press the app reads the
  registers and lists configuration registers that differ from the state when the panel was opened.
- **Why one tap sometimes gave several steps (capture 2026‑12‑14, 15:11):** the module keeps a button pressed until the
  next frame. VentHub sent "released" only after the reply to "pressed"; a lost Wi‑Fi packet (TCP retransmit after
  0.4 s) delayed that reply to 0.7 s → the controller auto‑repeated (menu item 7 → 4). In the menu auto‑repeat starts
  after ~0.3 s.
- Fix (verified live): write "pressed" and, 30–100 ms later, "released" **without waiting for the reply** — exactly one
  step every time. Both frames in **one** TCP segment do NOT work (module ignores the packet). The module answers one or
  two frames; VentHub closes the connection after such a press so a late reply cannot be mistaken for the next answer.
- On «Выключено» the arrows do nothing (setpoint unchanged); they change the setpoint only while the unit runs.
