# VIDI X Router Emulator — CircuitPython 9 touchscreen demo.
# This is a simulation with fictional client records. It does not join Wi-Fi,
# scan nearby networks, or inspect a real router or LAN.

import time
import board
import displayio
import bitmaptools
import terminalio
import analogio
import digitalio

DEVICE_TYPES = ["PC", "LAPTOP", "PHONE", "VIDI X", "NAS", "PRINTER"]
DEVICE_NAMES = ["Desktop PC", "Workshop Laptop", "Android Phone", "VIDI X #1", "Media NAS", "WiFi Printer"]
DEVICE_IPS = ["192.168.4.101", "192.168.4.102", "192.168.4.103", "192.168.4.104", "192.168.4.105", "192.168.4.106"]
DEVICE_MACS = ["02:11:22:33:44:01", "02:11:22:33:44:02", "02:11:22:33:44:03", "02:11:22:33:44:04", "02:11:22:33:44:05", "02:11:22:33:44:06"]
DEVICE_LINKS = ["5 GHz Wi-Fi", "5 GHz Wi-Fi", "2.4 GHz Wi-Fi", "2.4 GHz Wi-Fi", "Ethernet", "2.4 GHz Wi-Fi"]
DEVICE_RSSI = ["-42 dBm", "-55 dBm", "-61 dBm", "-48 dBm", "Wired", "-70 dBm"]
DEVICE_TRAFFIC = ["12.4 Mbps", "3.1 Mbps", "0.8 Mbps", "0.2 Mbps", "28.0 Mbps", "Idle"]

screen = board.DISPLAY
scene = displayio.Group()
canvas = displayio.Bitmap(160, 120, 5)
colors = displayio.Palette(5)
colors[0] = 0x08111E
colors[1] = 0x13243A
colors[2] = 0x1B3048
colors[3] = 0x285777
colors[4] = 0x344960
large = displayio.Group(scale=2)
large.append(displayio.TileGrid(canvas, pixel_shader=colors))
scene.append(large)

font = terminalio.FONT
font_w, font_h = font.get_bounding_box()
text_colors = displayio.Palette(2)
text_colors[0] = 0x08111E
text_colors[1] = 0xFFFFFF
text_colors.make_transparent(0)


def make_line(y, x=8, width=50):
    grid = displayio.TileGrid(font.bitmap, pixel_shader=text_colors,
                              width=width, height=1, tile_width=font_w,
                              tile_height=font_h, x=x, y=y)
    scene.append(grid)
    return terminalio.Terminal(grid, font)


def write_line(term, value):
    text = str(value)
    padding = 50 - len(text)
    if padding > 0:
        for _ in range(padding):
            text = text + " "
    term.write("\r" + text)


def rectangle(x, y, width, height, color):
    x1 = max(0, min(160, int(x)))
    y1 = max(0, min(120, int(y)))
    x2 = max(0, min(160, int(x + width)))
    y2 = max(0, min(120, int(y + height)))
    if x2 > x1 and y2 > y1:
        bitmaptools.fill_region(canvas, x1, y1, x2, y2, color)


title_line = make_line(5)
router_line = make_line(28)
hint_line = make_line(40)
list_first_lines = []
list_second_lines = []
for row in range(6):
    list_first_lines.append(make_line(52 + row * 28, x=12))
    list_second_lines.append(make_line(64 + row * 28, x=30))
footer_line = make_line(226)
detail_heading = make_line(5)
detail_count = make_line(29)
detail_name = make_line(48)
detail_lines = []
for row in range(7):
    detail_lines.append(make_line(72 + row * 19, x=13))
back_line = make_line(215)

screen.root_group = scene

# Touch support is optional on physical CircuitPython boards. Some firmware
# versions claim the display's SPI bus before a third-party XPT2046 driver can
# share it; in that case, the D-pad and A/B controls below remain usable.
touch = None
touch_cs = None
try:
    import xpt2046_circuitpython
    touch_cs = digitalio.DigitalInOut(board.TOUCH_CS)
    touch = xpt2046_circuitpython.Touch(board.SPI(), cs=touch_cs)
except (ImportError, ValueError, RuntimeError, OSError, TypeError) as error:
    if touch_cs is not None:
        touch_cs.deinit()
    print("[Router Emulator] Touch unavailable; use D-pad, A, and B:", error)

up_down = analogio.AnalogIn(board.BTN_UP_DOWN)
button_a = digitalio.DigitalInOut(board.BTN_A)
button_a.switch_to_input(pull=digitalio.Pull.UP)
button_b = digitalio.DigitalInOut(board.BTN_B)
button_b.switch_to_input(pull=digitalio.Pull.UP)

selected_device = 0
showing_details = False
was_touch_pressed = False
was_a_pressed = False
was_b_pressed = False
next_navigation_at = 0


def draw_list():
    canvas.fill(0)
    rectangle(0, 0, 160, 12, 1)
    rectangle(3, 14, 154, 10, 2)
    for index in range(6):
        row_y = 26 + index * 14
        if index == selected_device:
            row_color = 3
        elif index % 2 == 0:
            row_color = 1
        else:
            row_color = 2
        rectangle(3, row_y, 154, 13, row_color)
        rectangle(3, row_y + 13, 154, 1, 4)

    write_line(detail_heading, "")
    write_line(detail_count, "")
    write_line(detail_name, "")
    for line in detail_lines:
        write_line(line, "")
    write_line(back_line, "")
    write_line(title_line, "ROUTER EMULATOR")
    write_line(router_line, "SSID: VIDI-X-LAB   ROUTER: 192.168.4.1")
    write_line(hint_line, "6 SIMULATED CLIENTS  |  TOUCH A ROW FOR INFO")
    for index in range(6):
        marker = " "
        if index == selected_device:
            marker = ">"
        write_line(list_first_lines[index], marker + " " + str(index + 1) + " [" + DEVICE_TYPES[index] + "] " + DEVICE_NAMES[index])
        write_line(list_second_lines[index], DEVICE_IPS[index] + "   CONNECTED")
    write_line(footer_line, "D-PAD SELECT   A OPEN   B BACK")


def draw_details():
    canvas.fill(0)
    rectangle(0, 0, 160, 12, 1)
    rectangle(3, 17, 154, 13, 3)
    rectangle(4, 103, 60, 13, 3)
    write_line(router_line, "")
    write_line(hint_line, "")
    for index in range(6):
        write_line(list_first_lines[index], "")
        write_line(list_second_lines[index], "")
    write_line(footer_line, "")
    write_line(detail_heading, "DEVICE DETAILS")
    write_line(detail_count, "SIMULATED CLIENT " + str(selected_device + 1) + "/6")
    write_line(detail_name, DEVICE_NAMES[selected_device])
    write_line(detail_lines[0], "TYPE: " + DEVICE_TYPES[selected_device])
    write_line(detail_lines[1], "IP ADDRESS: " + DEVICE_IPS[selected_device])
    write_line(detail_lines[2], "MAC ADDRESS: " + DEVICE_MACS[selected_device])
    write_line(detail_lines[3], "LINK: " + DEVICE_LINKS[selected_device])
    write_line(detail_lines[4], "SIGNAL: " + DEVICE_RSSI[selected_device])
    write_line(detail_lines[5], "TRAFFIC: " + DEVICE_TRAFFIC[selected_device])
    write_line(detail_lines[6], "STATUS: CONNECTED (SIMULATED)")
    write_line(back_line, "< BACK TO DEVICE LIST")


def open_selected_device():
    global showing_details
    showing_details = True
    print("[Router Emulator] Selected:", DEVICE_NAMES[selected_device], DEVICE_IPS[selected_device])


def handle_touch(x, y):
    global selected_device, showing_details
    if showing_details:
        if y >= 205 or y < 28:
            showing_details = False
        return
    if y >= 52 and y < 220:
        index = int((y - 52) / 28)
        if index >= 0 and index < 6:
            selected_device = index
            open_selected_device()


draw_list()
print("[Router Emulator] Fictional router and six simulated clients; no Wi-Fi scan or network access.")

while True:
    changed = False
    now = time.monotonic()

    pressed = touch is not None and touch.is_pressed()
    if pressed and not was_touch_pressed:
        point = touch.get_coordinates()
        if point[0] is not None and point[1] is not None:
            handle_touch(point[0], point[1])
            changed = True
    was_touch_pressed = pressed

    a_pressed = not button_a.value
    b_pressed = not button_b.value
    if a_pressed and not was_a_pressed and not showing_details:
        open_selected_device()
        changed = True
    if b_pressed and not was_b_pressed and showing_details:
        showing_details = False
        changed = True
    was_a_pressed = a_pressed
    was_b_pressed = b_pressed

    raw_up_down = up_down.value
    direction = 0
    if raw_up_down > 60000:
        direction = -1
    elif raw_up_down > 25000 and raw_up_down < 45000:
        direction = 1
    if not showing_details and direction != 0 and now >= next_navigation_at:
        selected_device = (selected_device + direction) % 6
        next_navigation_at = now + 0.18
        changed = True

    if changed:
        if showing_details:
            draw_details()
        else:
            draw_list()
    time.sleep(0.025)
