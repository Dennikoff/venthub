# Запуск приточки (Электротест CON + Wi-Fi модуль VentControl) С ПРОГРЕВОМ.
# Нужен только Python 3. Компьютер должен быть в той же Wi-Fi сети, что и модуль.
#
#   1. Впишите IP модуля ниже (его видно в приложении или в роутере).
#   2. Запустите:  python3 start-with-warmup.py
#
# Что делает: если установка в аварии — сбрасывает её (команда 3),
# затем включает установку С ПРОГРЕВОМ (команда 1) и минуту показывает состояние.
# DRY_RUN = True — только показать состояние, ничего не отправлять.

IP = "192.168.1.112"   # <-- IP вашего модуля
DRY_RUN = False

import socket, struct, sys, time

STATES = {
    0: "Выключено", 1: "Прогрев", 2: "Работа, нагрев водой", 3: "Работа, нагрев электричеством",
    4: "Работа, рециркуляция", 5: "Работа, рекуперация", 6: "Работа, охлаждение",
    7: "Работа, охлаждение рециркуляцией", 8: "Продувка", 9: "Разморозка рекуператора",
    10: "АВАРИЯ: угроза замораживания по обратной воде", 11: "АВАРИЯ: угроза замораживания по воздуху",
    12: "АВАРИЯ: угроза замораживания по термостату", 22: "АВАРИЯ: вентилятор притока",
    23: "АВАРИЯ: фильтр", 25: "АВАРИЯ: пожар", 26: "АВАРИЯ: защита калорифера",
}


def crc16(b):
    c = 0xFFFF
    for x in b:
        c ^= x
        for _ in range(8):
            c = (c >> 1) ^ 0xA001 if c & 1 else c >> 1
    return struct.pack("<H", c)


def request(pdu):
    frame = bytes([1]) + pdu
    with socket.create_connection((IP, 502), timeout=5) as s:
        s.sendall(b"\0" * 8 + frame + crc16(frame))  # 8 нулевых байт + Modbus RTU
        reply = s.recv(512)
    if len(reply) < 5 or crc16(reply[:-2]) != reply[-2:]:
        raise RuntimeError("модуль ответил некорректно: " + reply.hex())
    if reply[1] & 0x80:
        raise RuntimeError("контроллер вернул ошибку Modbus %d" % reply[2])
    return reply


def state():
    r = request(struct.pack(">BHH", 0x04, 4, 1))  # input register 4 = состояние
    code = struct.unpack(">H", r[3:5])[0]
    return code, STATES.get(code, "Состояние %d" % code)


def command(value):
    request(struct.pack(">BHHBH", 0x10, 6, 1, 2, value))  # holding 6 = управление


try:
    code, text = state()
except OSError as e:
    sys.exit("Нет связи с модулем %s: %s" % (IP, e))
print("Сейчас:", text)
if DRY_RUN:
    sys.exit(0)

if code >= 10:
    print("Сбрасываю аварию…")
    command(3)  # «Выключение установки (или выход из аварийного режима)»
    time.sleep(3)
    print("После сброса:", state()[1])

if code in (2, 3, 4, 5, 6, 7):
    print("Установка уже работает — ничего не делаю.")
    sys.exit(0)

print("Включаю С ПРОГРЕВОМ (команда 1)…")
command(1)  # «Включение установки с прогревом»
for _ in range(12):
    time.sleep(5)
    print(" ", state()[1])
print("Готово. Если снова «угроза замораживания» — проверьте автомат калорифера и снизьте скорость.")
