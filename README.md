# VIDI X Emulator Studio

A full-featured, multi-instance browser emulator for the **VIDI X (ESP32-WROVER)** Croatian microcomputer, built with TypeScript, React, HTML5 Canvas, and Web Audio.

## Features

The feature list below describes the **simulator's** hardware model. Some controls and sensors use simplified or virtual pin mappings and are not physical wiring instructions. For real-board Arduino C++, use the [VIDI X C++ AI skill](docs/vidi-x-cpp/SKILL.md), which is also available to copy or download at the bottom of the Home screen.

### 1. Simulated Hardware Suite
- **ILI9341 320×240 16-bit RGB565 TFT Display**: Full pixel framebuffer supporting `Adafruit_ILI9341`, `Adafruit_GFX`, and `TFT_eSPI` APIs (`fillScreen`, `drawPixel`, `drawLine`, `drawRect`, `fillRect`, `drawCircle`, `fillCircle`, `fillTriangle`, `print`, `println`, `printf`, `drawString`, `drawBitmap`, `pushImage`).
- **XPT2046 Resistive Touchscreen (`TOUCH_CS = 4`, `TOUCH_IRQ = 12`)**: Click and drag directly on the 320×240 screen to trigger `ts.touched()` and `ts.getPoint()` (`x, y, z`).
- **Simulated VIDI X Buttons (Both Analog Resistor Ladder & Digital Modes)**:
  - **D-Pad UP / DOWN (`GPIO 35`)**: Analog resistor ladder (`UP = 4095`, `DOWN = 2000`, `IDLE = 0`) + direct `BTN_UP` / `BTN_DOWN` digital reads.
  - **D-Pad LEFT / RIGHT (`GPIO 34`)**: Analog resistor ladder (`LEFT = 4095`, `RIGHT = 2000`, `IDLE = 0`) + direct `BTN_LEFT` / `BTN_RIGHT` digital reads.
  - **SELECT / START**: Physical-style `digitalRead(27)` is active-low SELECT and `digitalRead(39)` is active-low START. For older simulator sketches, `analogRead(27)` retains the virtual SELECT/START ladder (`SELECT = 4095`, `START = 2000`, `IDLE = 0`), and `BTN_SELECT` / `BTN_START` remain virtual digital aliases.
  - **Action Buttons `A` (`GPIO 32`) & `B` (`GPIO 33`)**: Tactile arcade buttons supporting both `INPUT_PULLUP` digital reads and analog reads.
  - **System Keys**: `MENU` / `VOL+` / `VOL-` (`GPIO 13`), `BOOT` (`GPIO 0`), `EN / RESET`, and `ON/OFF` power switch.
- **Piezo Speaker / DAC1 Audio (`GPIO 25`)**: Real-time Web Audio square-wave synthesizer supporting `tone()`, `noTone()`, and `ledcWriteTone()` with per-board mute and volume controls.
- **Virtual Environmental & Audio Sensors**:
  - **MCP9700A Temperature Sensor (`GPIO 26` / `GPIO 39` via jumper)**: Interactive `-10°C` to `60°C` slider ($V_{out} = 500\text{mV} + 10\text{mV}/^\circ\text{C}$).
  - **Legacy simulated light sensor (`analogRead(39)`)**: Interactive `0%–100%` slider retained for existing simulator sketches. `digitalRead(39)` reads START; this virtual analog mapping is not evidence of an onboard physical light sensor.
  - **Microphone AGC (`GPIO 36 / SENSOR_VP`)**: Real-time audio waveform generator on ADC1_CH0.
  - **Infrared Transceiver (`IR_PIN = 15`, `IR_TX_PIN = 12`)**: Virtual NEC IR remote buttons + cross-board IR broadcasting.
- **Onboard LEDs & Virtual MicroSD Card (`SD_CS = 22`)**:
  - `PWR`, `STAT (GPIO 2 / 33)`, `RF (WiFi/ESP-NOW/BT)`, and `SD` indicator LEDs.
  - Per-board persistent virtual MicroSD filesystem (`SD.begin()`, `SD.open()`, `SD.exists()`, `SD.remove()`).

### 2. Multi-Device Simulation (Wireless & Wired Interconnects)
- **Simulate Multiple VIDI X Units Simultaneously**: Spawn 1, 2, 3, 4+ independent VIDI X boards in the same workspace, each with its own MAC address, IP address, framebuffer, audio synth, and Arduino VM.
- **Wireless RF Bus (`ESP-NOW`, `WiFi UDP`, `BluetoothSerial`, `IR`)**: Boards can broadcast or unicast packets to each other with a live RF Packet Sniffer.
- **60-Pin Expansion Header Jumper Wire Patch Bay**: Connect virtual jumper wires between any two boards' GPIO pins, including UART and digital/PWM lines. The old virtual UART2 defaults use GPIO 16/17, but those pins are reserved by WROVER PSRAM and must not be used for physical wiring.

### 3. Local network map (2D)

The **Network Map** workspace shows an imported snapshot as Wi-Fi/router nodes and device icons. It can display every SSID and device record present in the JSON, but the web page itself cannot scan nearby Wi-Fi or freely discover LAN clients. On Linux with NetworkManager and a Wi-Fi adapter, use **Linux helper** in the page or run `python3 scripts/network_map_snapshot.py --output network-map.json`; then import that file. It asks the local adapter for visible SSIDs and signal levels. To also include IPs already in the neighbor cache of the currently connected Wi-Fi, explicitly add `--include-neighbors`—and only do that on a network you administer. It does not probe devices or ports. A VM's virtual adapter may not expose nearby radio networks. For a fuller client list, convert your own router's client list/export to this JSON format; nearby SSIDs do not reveal their connected devices. Imported snapshots are saved only in the current browser's local storage and can be cleared from the map.

Use **JSON template** in the workspace for the accepted format (`version: 1`, a `networks` array, and optional `devices` per network). For example:

```json
{
  "version": 1,
  "networks": [
    {
      "ssid": "Example Wi-Fi (replace this)",
      "security": "WPA2 (example)",
      "signalDbm": -52,
      "routerName": "Example router",
      "routerIp": "192.0.2.1",
      "devices": [
        { "name": "Example PC (replace this)", "kind": "pc", "ipAddress": "192.0.2.20", "status": "online" }
      ]
    }
  ]
}
```

Device `kind` values are `pc`, `phone`, `server`, or `other`; `status` can be `online`, `offline`, or `unknown`. A network may provide `signalDbm` or `signalPercent` and `connected: true`. The example layout in the UI is synthetic and is explicitly labelled as such.

### 4. Hardware Extension Bus Architecture (`src/emulator/extensions/registry.ts`)
- Every simulated VIDI X board exposes a 60-pin `ExtensionBusContext` (`readDigital`, `writeDigital`, `readAnalog`, `writeAnalog`, `sendSerialRx`, `emitInterrupt`) managed by `ExtensionRegistry`, ready for plug-and-play hardware extensions.

## Premade examples

On the Home screen, choose **C++** or **Python** next to any example, then run it or copy it to Saved Projects. Block templates also retain their **Blocks** choice. Each language is a separate premade program: selecting a language does not convert or replace an existing saved project, and a saved copy keeps its chosen mode.

**Router Emulator** has a real-network C++ variant and a display-only CircuitPython variant. When flashed to a physical VIDI X, the C++ sketch starts a WPA2 2.4 GHz access point (`VIDI-X-Router`, password `vidix-demo`), runs a local captive-portal-style status page, and displays the actual connected-client count. Connect a phone to that SSID and open `http://192.168.4.1/`; the AP is isolated and does not provide internet. Change the demo password in the sketch before using it outside a lab.

The page is a live dashboard of the network:

- **Rename the network at runtime.** The page has a field for the network name (SSID) and the password. Applying it pushes the new configuration into the Wi-Fi driver while the access point keeps running, so the board does not need to be reflashed. Connected devices normally drop off and have to join again with the new name. The name and password are stored in NVS and restored on the next boot. The same is possible from the serial console at 115200 baud: `ssid <name>`, `pass <password>` (with no password for an open network), `clients`, and `help`.
- **Device details.** Every device that joined the network is listed with its IPv4 address (from the DHCP lease table), Wi-Fi MAC address, signal strength, negotiated Wi-Fi generation, association ID, first/last seen time, and the number of requests it made. Devices that already left are kept in the list and marked as such.
- **Best-effort operating system.** The operating system is **not** readable from a Wi-Fi association. The page shows a best-effort label derived from what the device's own browser reports when it opens the page (for example `Android`, `iOS / iPadOS`, `Windows`, `macOS`, `Linux`, `ChromeOS`), together with the reported platform, browser, language, and whether the device has a touch screen. It stays *Not reported* for devices that never open the page.
- **Request log.** Every HTTP request the router answers is recorded with its time, method, path, client address, and user agent, so the page can show what a phone actually asked for (for example the captive-portal probes). The status polling of the page itself can be hidden with a checkbox.

The on-board screen shows the live network name, the client count, the number of served requests, and the IP/MAC of the connected clients. The same sketch works on Arduino-ESP32 cores 2.x (ESP-IDF 4.x) and 3.x (ESP-IDF 5.x); the sketch picks the matching ESP-IDF station-list API at compile time, reads the access-point channel from the AP configuration so the newer ESP-IDF Wi-Fi API stays supported, and declares every type it uses in a function signature above the include block, because the official VIDI X compiler injects generated prototypes near the top of the file. The browser emulator cannot broadcast Wi-Fi, so its AP/client count is only mocked and it never claims to know real devices; the CircuitPython variant is explicitly labelled as a display simulation and does not start the AP. Standalone files are [`examples/RouterEmulator/RouterEmulator.ino`](examples/RouterEmulator/RouterEmulator.ino) and [`examples/CircuitPythonRouterEmulator/code.py`](examples/CircuitPythonRouterEmulator/code.py). CircuitPython touch is optional and depends on a compatible XPT2046 driver/shared-SPI setup; if it cannot initialize, use A/B and the D-pad.

The Python versions use CircuitPython 9's built-in `board.DISPLAY`, `displayio`, `bitmaptools`, and other standard modules. The 3D games are independent, lower-resolution implementations of the maze and FPS games, so their appearance and speed differ from the C++ versions. They draw a complete frame before updating the display; the maze also avoids redrawing an unchanged view. The actual frame rate and any remaining LCD scan-line tearing depend on the hardware. The optimized maze is also available as [`examples/CircuitPythonMaze/code.py`](examples/CircuitPythonMaze/code.py). Existing saved copies are not overwritten; make a new copy to get the updated code. The two-board Pong and FPS examples exchange compatible ESP-NOW packets between C++ and Python. Make sure both real boards use the same Wi-Fi channel.

Hardware details for the Python examples:

- The five RGB LEDs use the optional `neopixel` library; without it the examples still run without the LED effects. Temperature input and the LEDs share GPIO 26 and cannot be used at the same time.
- The painter, diagnostics and quiz support the D-pad without extra libraries. Their optional touch driver is `xpt2046_circuitpython`. On standard CircuitPython 9 firmware, the built-in display already owns the LCD's SPI pins; touch needs a compatible shared-bus/display initialization and calibration. If touch setup fails, these examples report it on serial and continue with the D-pad. The simulator's touch support is not proof that it works on a physical board.
- In the Python oscilloscope, **B** switches between sound and infrared receive, because CircuitPython's VIDI X `IRRX` and speaker aliases both use GPIO 25. In infrared mode, **A** sends NEC command 0x45. Actual IR wiring and reception need verification on your board.
- The gyro example needs an external MPU-6050 as described below. VIDIIC shares pins with A/B.
- The **Wired GPIO & UART Bridge** replaces the old misleading “MicroSD Telemetry” label; the original example was a bridge and did not log to SD. Cross each board's GPIO 15 (TX) to the other's GPIO 27 (RX), connect ground to ground, and optionally cross GPIO 26 to GPIO 14 for the digital signal. Those pins share IR TX, SELECT, RGB LEDs and the microphone, respectively; do not use those onboard functions while they are wired. Use 3.3 V logic, not 5 V, and verify the expansion header pinout before connecting. GPIO 16/17 are used by the WROVER's PSRAM and are not safe UART choices on physical hardware.

The simulator, CircuitPython cross-compiler and host-side API mocks test these examples; they are not a substitute for testing on physical VIDI X boards.

## C++ simulation compatibility

The browser runs an Arduino C++ **subset** through a translator, not a full ESP32 compiler. The simulated `Preferences` API stores supported typed values per virtual board and namespace in browser local storage; if storage is blocked, values last only for the current page session. This is separate from the physical board's NVS. The emulator maps touch directly to display coordinates, so `calibrateTouch` does not perform physical calibration, and `ESP.getFreeHeap()` reports a simulated estimate. Real hardware and other libraries may behave differently.

## Code Studio

Choose **Open Code Studio** from Home, or edit a saved C++/Python project. The editor is locally bundled Monaco with syntax highlighting, minimap, folding, bracket matching, VIDI X completions/snippets, and `Ctrl+S`, `Ctrl+Shift+B`, and `Ctrl+Enter` shortcuts. Edits continue to auto-save through the existing saved-project storage. **CHECK BUILD** translates and validates code for the emulator; **BUILD & RUN SIM** runs it on the virtual board. Neither action produces native ESP32 firmware or flashes a physical device.

The C++ **COMPILE ON VIDI X** action submits the hardware-ready `.ino` through the same URL-encoded form observed in the official editor (`POST /compile`, fields `code` and `filename`) and opens the official result page in a new tab. That page reports compiler diagnostics and provides VIDI X's ESP Web Tools `Upload!` button; click it and follow the browser's USB prompts to flash. One captured compile took 118 seconds, so allow a few minutes. This is an observed form handoff, not a documented or versioned API, and the official page/response can change. The app does not read the result back or flash from its own tab. For CircuitPython, Code Studio still links to the official [VIDI X Code Editor](https://code.vidi-x.org/Editor/) and provides copy/export. Physical-board tests are still required.

## Compiling a C++ project for VIDI X

New C++ starter projects include the LovyanGFX display configuration needed for a real VIDI X v1.1. In Code Studio, use **COMPILE ON VIDI X** to submit a hardware-ready `.ino` and open the official compiler result; then use its **Upload!** button for a connected board. Alternatively, use **COPY .INO** or **EXPORT .INO** for a manual workflow. These actions prepare a separate copy and do not change your saved code. Untouched older starters are updated automatically, while projects containing edits are left intact. For an edited older starter that is missing `LGFX`, the copy/export and official compile actions add the display configuration to the output.

A standalone copy of the fresh starter is also available at [`examples/VIDIXStarter/VIDIXStarter.ino`](examples/VIDIXStarter/VIDIXStarter.ino). It needs LovyanGFX and FastLED. When using Arduino IDE, choose **ESP32 Wrover Module** and enable PSRAM. Arbitrary projects may also use simulator-only APIs or need additional libraries; review their generated code before uploading to hardware. The display has no dedicated reset GPIO (`pin_rst = -1`); GPIO 4 is touch chip select.

The C++ maze now includes its VIDI X LovyanGFX display setup in the editor itself. A standalone copy is available at [`examples/VIDIXMaze/VIDIXMaze.ino`](examples/VIDIXMaze/VIDIXMaze.ino): paste it into the [VIDI X online editor](https://code.vidi-x.org/) or upload the file, then compile and upload it to the board. Existing saved maze projects are left untouched; for an older saved copy, use **COPY .INO** or **EXPORT REAL HW .INO** to add the missing display configuration to a separate output. The FastLED `No hardware SPI pins defined` message is an informational FastLED message, not the `LGFX` compilation error; it does not configure the LCD's LovyanGFX SPI bus.

## Running the CircuitPython starter on VIDI X

The new Python starter uses the built-in `board.DISPLAY`, `displayio`, `terminalio`, `digitalio`, and `analogio` APIs in CircuitPython 9. It does **not** require an external sensor or extra libraries by default. The D-pad moves the ball and A increases the score. The starter does not include touch, sound, or RGB LED libraries.

In the Python editor, use **EXPORT .PY** to download `code.py`, or use the standalone [`examples/CircuitPythonStarter/code.py`](examples/CircuitPythonStarter/code.py). The VIDI X uses the original ESP32, which does **not** appear as a USB storage drive. To put the file on the board, use a serial-capable editor such as [Thonny](https://thonny.org/):

1. Connect the VIDI X by USB. In Thonny choose **Tools → Options → Interpreter**, select **CircuitPython (generic)** and your board's serial port.
2. Open the downloaded file, then choose **File → Save as → CircuitPython device** and save it as `/code.py`. Back up an existing file first. Alternatively, paste the code into the VIDI X Python editor you already use.
3. Run the code or press reset. CircuitPython starts `/code.py` on reset; if an older `/code.txt` exists, it takes precedence, so back it up and rename it if needed.

For more on ESP32 file access, see [Adafruit's guide](https://learn.adafruit.com/welcome-to-circuitpython/the-circuitpy-drive#boards-without-circuitpy).

Untouched old Python starters and gyro premades are updated automatically when the website is refreshed; projects with edits are kept as-is. If an edited older example reports `adafruit_mpu6050`, create a new **Gyroscope** premade project and manually carry over your changes, or install the Adafruit library and its dependencies for that old code. The old immediate-mode display calls and `mpu.roll` / `mpu.pitch` are simulator-only, not CircuitPython APIs.

### Optional external MPU-6050

The gyro premade and its standalone [`examples/CircuitPythonGyro/code.py`](examples/CircuitPythonGyro/code.py) read an **external MPU-6050** directly over I2C: no Adafruit MPU library or other sensor package is needed. On a real VIDI X, connect an MPU-6050 breakout to VIDIIC, following the breakout's **3.3 V logic and power requirements**. VIDIIC SCL is GPIO 32, SDA is GPIO 33; connect grounds together and use appropriate I2C pull-ups to 3.3 V (many breakouts include them). Check the board's switch/jumper configuration and the breakout's voltage requirements before wiring. The default I2C address is `0x68`; if the sensor's AD0 pin is high, change `MPU6050_ADDRESS` to `0x69` in the file.

VIDIIC shares GPIO 32 and 33 with buttons A and B. Do not press A/B while the bus is active; use MENU to score. The D-pad also moves the ball. Gyro rates are shown in degrees per second, while tilt is estimated from accelerometer readings and represents approximate static inclination, not sensor fusion. If the sensor is not found or a read fails, the screen and serial output report the problem and the example continues with the D-pad; tilt requires a working external sensor. Reset the board after connecting or repairing the sensor to try again. The default starter leaves `USE_MPU6050 = False` and uses A without opening I2C. To use the gyro version, export the **Gyroscope** premade (or download its standalone file) and save it to the board as `/code.py` using the Thonny steps above. Other examples may use optional libraries or shared pins as noted above.

The starter and gyro example are tested in the simulator and against strict host mocks of the CircuitPython APIs. Those tests do not replace a test on a physical VIDI X.

## TextShare and LocalShare

`/textshare/` is a small chat room for the devices in the same room. It has one tab for everybody in the room and one tab per device, so a message can go to a single PC or to all of them; a device that leaves keeps its tab, marked as gone, instead of silently turning a private message into a broadcast. Every device gets a name and a warm, earthy colour, and the room shows who is typing.

A large paste (a block of code, for example) is detected automatically and becomes its own scrollable block instead of flooding the message box, so the conversation can carry on normally while the block rides along with the next message. The block can be copied before it is sent and after it arrives. Any file can be attached, not only text: images and videos are shown inline, other files arrive as a card with a download button. TextShare and LocalShare use the same device rooms, so devices on either page can communicate. TextShare accepts up to 10 MiB per item; larger pasted text is sent as a text file. Files are transferred unchanged, while previews and copied text are decoded as UTF-8.

Devices normally discover each other when they have the same public IP address. If they do not appear, enter the same optional room code on both devices (also supported by LocalShare). Room codes are not passwords, so share only with trusted devices. TextShare relays content through the server in memory without writing it to disk; its history is held in the browser tab until cleared, refreshed, or closed.

A device is one computer, and it says so when it opens its connection: the name of the browser is kept in the browser and given to the room, so a computer that opens a second page of the site, or that comes back before its old connection is closed, is still one device and is shown once and not twice. The name of a device does not change when it comes back, so a tab that was open keeps its place. Whenever a device joins the room, leaves it, changes its name or moves to another room, every device that is already there is told, and the list of devices is never old. When a device has more than one page open, the page that came last is the one that answers, so a file is never delivered twice.

## HTML Studio

`/htmlstudio/` is a live HTML editor. The code sits on the left and the rendered page updates on the right while you type. It has several tabs, so a few pages can be open at once, and every tab is saved automatically in the browser, so a refresh or a restart keeps the work.

Typing is helped along: `Tab` indents the selection, `Enter` opens an indented line, brackets close themselves, and typing `>` after an opening tag adds the matching closing tag. The preview can be shown at full width, at tablet width, or at phone width, and the divider between the two sides can be dragged to resize them. A document can be opened from disk, copied, or downloaded as an `.html` file, and `Ctrl+S` saves right away.

The checkbox **Suggestions** in the toolbar turns on a list of the words that may come next, the way a script editor of a game engine offers the names of its own functions. It knows the tags of HTML, the attributes of the tag that is being written, the values an attribute may take, the class names and the ids that the document already uses, the properties of CSS inside a `<style>` tag, and the words of JavaScript inside a `<script>` tag. The list stands under the caret, `Ctrl+Space` opens it at any time, the arrow keys move through it, `Enter` or `Tab` takes the word that is chosen, and `Escape` puts it away. The choice is remembered, so the list is there again on the next visit once it has been asked for. The lists themselves live in `htmlstudio/suggestions.js`, away from the editor.

The workspace lives in cookies scoped to `/htmlstudio`, so it never bloats the request headers of the other pages. A workspace too large for that budget moves into local storage instead, and the badge in the header shows which one is in use. The preview runs in a sandboxed frame: scripts work, but the previewed page cannot read the cookies of the studio itself.

On the Ubuntu VM, run `bash setup.sh` from the repository to build and deploy the emulator, LocalShare, TextShare, HTML Studio, and the chess page. Setup attempts to enable network time if the system clock is not synchronized, and it waits up to 15 minutes for apt locks without deleting lock files. If apt reports a repository file is “not valid yet”, check `timedatectl`, the VirtualBox host's clock, and the VM's access to network time (UDP 123); setup does not bypass apt's date checks. The existing LocalShare systemd service handles both sharing pages; no additional Cloudflare Tunnel is needed.

## Chess puzzles

`/chess/` is a page of chess puzzles. The puzzles come from the public puzzle database of [Lichess](https://lichess.org/training), which holds millions of them and is free to use. A puzzle is asked for at random, and the visitor plays the side that the puzzle is meant for.

The page says at once when a move is wrong, and the board stays where it was so the move can be tried again. A **Hint** tells the visitor the theme of the puzzle and the piece that has to move, and **Give up** shows the whole line. The page also explains how a chess puzzle is solved: where to look for the forcing moves, which themes to look for, and what to do when the visitor is stuck.

A pawn that reaches the last rank is asked what it is to become: a queen, a rook, a bishop or a knight. The choice is played, and not another one, so a pawn may become something smaller on purpose. The board is shown from the side of the visitor, so a visitor who plays black sees it the way black sees it.

Everything happens in the browser of the visitor. The page asks Lichess for a puzzle, keeps the line in the memory of the tab, and judges every move with the rules of chess. The site sends the page and nothing else: there is no chess service on the Raspberry Pi or on the phone, no route for one in the web server, and nothing to restart when it stops. The other side is played by Lichess as well: by the [tablebase](https://tablebase.lichess.org) when the position has few enough pieces, by the cloud engine of Lichess when it has already looked at that position, and otherwise by the line that the Lichess engine found when the puzzle was made. The page says where the move of the opponent came from.

To put the page on the site, run `bash scripts/deploy.sh` on the machine that serves it, the Raspberry Pi or the phone with Termux. The script publishes the page as plain files and gives the web server the routes for it. On the phone the files land in `$PREFIX/var/www/html/chess`, and nginx answers them on port 8080, which is where the tunnel points.

A machine that was set up before still has the chess service, and the web server of it still sends the requests of the page to that service. The deploy takes both away: the service is stopped, disabled and removed, and the configuration of the web server is written again without the route to it.

The rules of chess are in `chess/chess-rules.js`, which the browser uses, so the board and the judgement of a move can never disagree. The tests of that file are the perft counts, the numbers every chess program has to give, so the rules are the rules of chess and not only something that looks like them.

The talks with Lichess are in `chess/lichess.js`, and the hints of the themes are in `chess/themes.js`. Both are browser modules that are published next to the page.

The files of the page are sent with `Cache-Control: no-store`, so a visitor never keeps an old copy of one of them. The page is made of modules that are loaded by the browser, and a visitor that had an old copy of one of them would run a page that is half old and half new.

### When the chess page does not work

The page needs a connection to the internet, because the puzzles and the moves of the opponent come from Lichess. When there is no connection, the page says so and offers to try again.

The addresses that are asked are these, and all of them allow a request from a page on another address, so the browser may ask them itself:

```text
https://lichess.org/api/puzzle/next
https://lichess.org/api/cloud-eval
https://tablebase.lichess.org/standard
```

To see what the browser asks, open the developer tools of the browser, go to the network tab, and reload the page. The requests to `lichess.org` and to `tablebase.lichess.org` are the whole of it: there is nothing to `curl` on the machine that serves the page, and no service to look at.

## Sign in

`/login/` is the sign-in page of the site. It asks for an account and a password, and it looks like the rest of the site: warm paper and ink, the same colours and the same panels as TextShare, and nothing on it that shouts.

Nothing on the site asks for an account for now, and every page works the same with or without one. The page and the service behind it are there so that the accounts have a place to live, and so that the way of signing in is settled before there is something to sign in to.

### The service that holds the accounts

The page itself is a plain file, like the other pages. The accounts are held by a small service that runs on the machine that serves the site — on the phone that is inside the Termux prefix, and on the Raspberry Pi it is `/opt/login`. It listens on the loopback interface of the machine and nowhere else, so nothing outside the machine can reach it; the web server is the one that passes the requests of the page to it.

The accounts are in one SQLite file. On the phone it is `$PREFIX/var/lib/vidix/login.db`, and on the Raspberry Pi it is `/var/lib/vidix/login.db`. The file belongs to the user that runs the service and to nobody else.

A password is never written down. What is kept is a hash of it, made with scrypt and a salt of its own, and the hash is all there is to compare a password with. The session that follows is a cookie with `HttpOnly` and `SameSite=Lax`, so a page on another site cannot make the browser of a visitor sign in or sign out, and only a hash of the number in the cookie is written down, so a copy of the database is no good to sign in with.

An address that tries ten wrong passwords is turned away for a quarter of an hour.

### Making an account

There is no sign-up on the site, on purpose: an account is made on the machine, by the person who owns it. On the phone:

```bash
node $PREFIX/var/lib/vidix/login/accounts.mjs add marin
```

The command asks for the password twice, without showing it. The other commands of it are `list`, `password <account>` and `remove <account>`. The same commands work on the Raspberry Pi, with `/opt/login/accounts.mjs`.

### What the deploy does with it

`bash scripts/deploy.sh` publishes the page, puts the program of the service in place and starts the service again. The database is not touched, so the accounts of the site survive every publish. The watchdog looks after the service the way it looks after the relay, and restarts it when it stops answering.

The phone holds the accounts of the site, so the file is worth keeping a copy of. A phone can be wiped, and with it the accounts:

```bash
cp $PREFIX/var/lib/vidix/login.db ~/login-backup.db
```

## Search engines

The site is submitted to the search engines through two channels, and both are set up in the repository.

The **sitemap** is the list of pages. `scripts/seo/pages.mjs` is the single list of the pages that should be indexed, with the source files of each one. `scripts/seo/build-sitemap.mjs` writes `sitemap.xml` and `robots.txt` from it, and setup publishes both at the site root. The `lastmod` of a page is the date of the last commit that touched its sources, so it changes only when the content really changed. Every page carries a description, a canonical link, and Open Graph and Twitter card tags, so the pages also look right when they are shared in a chat or on a social network.

The **push channel** is IndexNow. `scripts/seo/submit-indexnow.mjs` tells the participants that the pages changed the moment a deploy finishes. IndexNow reaches Bing, Yandex, Naver, Seznam and Yep. Google does not take part in the protocol, so Google keeps reading the sitemap, and the Google workflow is unchanged.

To prove that the site owns the host, the key in `scripts/seo/indexnow.key` is published at the site root as `<key>.txt`. The key is not a secret in the usual sense: the protocol makes it public on purpose, so it is kept in the repository and stays the same across deploys. Set `INDEXNOW_KEY` to use a different one, and set `INDEXNOW_DRYRUN=1` to print the request without sending it. A failed ping is reported and never breaks the deploy.

Bing Webmaster Tools is where the site itself has to be added by hand, because that needs an account. The quickest way, if the site is already verified in Google Search Console, is to sign in at [bing.com/webmasters](https://www.bing.com/webmasters), choose **Import**, sign in with the same Google account, and pick the site. Bing verifies it and brings the sitemaps across. To verify without Google, download `BingSiteAuth.xml` from Bing Webmaster Tools and save it as `scripts/seo/BingSiteAuth.xml`; setup publishes it at the site root. That file is not in the repository, because it belongs to the Bing account.

`scripts/seo/README.md` has the details, including how to check that the files are being served.

## Running the server

The site runs on a plain Linux server: nginx serves the files, a small Node service handles the WebSocket relay for the sharing pages, and a Cloudflare Tunnel puts it on the internet without opening a port. `setup.sh` prepares all of that.

The page at the site root is `site/home.html`. It is a menu: the name of the site and the five tools, with nothing else on it, so that nothing has to be read before the page can be used. `scripts/__tests__/homepage.test.mjs` holds it to that.

The menu is a black face with five buttons on it, each one with a white border and the name of a tool on it. The buttons are large enough to be pressed with a thumb, which matters on a phone. The face of the page is black so that a phone does not flash white before the page arrives, and there is no colour in it but black, white and the grey of the name of the site.

The same menu is given to every screen. A phone and a computer are given the same page, because a page that is drawn differently from one device to the next is a page that is broken on one of them. There is not a single width in the styles of the page, so there is nothing that could tell the two apart.

The border of a button is a magnet: it is pulled towards the pointer, while the text of the button stands still. A visitor who asked for less movement gets none of it, and the border stays where it is.

The change from the menu to the page that is opened is a movement and not a cut. The text of the button that is chosen slides into the heading of the page it opens, on a phone and on a computer alike: the browser is asked for the view transitions, the name of the tool is given to the text of the button while it is chosen, and every page of the tools answers to that name. A browser that does not know the view transitions gets the arrival on its own.

It runs on a Raspberry Pi as well as on an x86 server. The Pi needs Raspberry Pi OS 64-bit, and the same script does the work:

```bash
git clone https://github.com/MARINBRU/vidi-x-emulator.git
cd vidi-x-emulator
sudo VIDIX_DEPLOY_HOOK_SECRET='a-long-random-string' bash setup.sh
```

The script picks the Cloudflare package that matches the processor, so the same command works on an arm64 Pi and on an amd64 server.

### Publishing a later change

`setup.sh` prepares the machine. `scripts/deploy.sh` publishes the site, and it can be run as often as needed:

```bash
bash scripts/deploy.sh
```

It fetches the branch, installs the dependencies, builds, publishes the files, restarts the relay, reloads nginx, and tells the search engines about the change. A service that the machine does not have yet is installed by it as well, so a page that is added later does not need the setup script again. A build takes about twelve seconds on an x86 machine and a little longer on a Pi. `VIDIX_BRANCH` selects the branch, and it defaults to `main`.

### Updating it from somewhere else

There are three ways, and they all end at the same place.

**Over the network, by hand.** The deploy hook listens on `127.0.0.1:3090` and checks a shared secret before it does anything. The request has to carry the secret as an `X-Hub-Signature-256` header, or as a `secret` field in the body. It only listens on the loopback interface, so it is not reachable from the internet on its own; the Cloudflare Tunnel or a reverse proxy is what exposes it, and the tunnel should require the secret as well.

**Automatically, when something is pushed.** The workflow in `.github/workflows/deploy.yml` sends that request after every push to `main`. It needs two repository secrets: `DEPLOY_HOOK_URL`, the public address of the hook, and `DEPLOY_HOOK_SECRET`, the same secret the server uses. The workflow never gets access to the server itself, it only asks the server to deploy.

**Without a network at all.** The deploy script can be run over SSH:

```bash
ssh you@your-server 'cd /opt/vidi-x-site && bash scripts/deploy.sh'
```

### Staying up

An unattended machine needs something to notice a crash, so `setup.sh` installs a watchdog that checks the relay and the site every five minutes and restarts whatever is not answering. It also limits the size of the system journal and the nginx log, because on a small card an unbounded log is what actually fills the disk.

The rest is hardware:

- **A backup power supply.** A Raspberry Pi does not survive a power cut cleanly, and the filesystem is what gets damaged. A UPS with a supercap is enough for this load.
- **The system on an SSD, not the card.** The card is only good for booting. An SSD has no moving parts and does not wear out the way a card does.
- **A wired connection.** The tunnel is more stable over a cable.
- **Enough memory.** A build needs about 700 MB of memory on its own, so a machine with 4 GB can build and serve at the same time.

### Running it on an old Android phone

An old phone can be the host instead of the Pi. It is not a Raspberry Pi, so a few things are different, but the site, the nginx configuration, the relay, and the deploy hook are exactly the same code.

#### 1. Install Termux

Install **Termux** and **Termux:Boot** from [F-Droid](https://f-droid.org/packages/com.termux/) or the [Termux GitHub releases](https://github.com/termux/termux-app/releases). Do not use the Play Store version: it is years out of date and it cannot install these packages.

Open Termux once and let it finish the first run.

#### 2. Give it the shared storage and the packages

```bash
termux-setup-storage
pkg update && pkg upgrade
pkg install git
```

`termux-setup-storage` asks for permission to read the shared storage. It is needed for the repository to be reachable in the normal places.

#### 3. Fetch the code and run the setup

```bash
git clone https://github.com/MARINBRU/vidi-x-emulator.git
cd vidi-x-emulator
bash setup-termux.sh
```

The script installs the packages, builds the site, publishes it, and starts the services. It takes a few minutes, because the site is built on the phone.

Everything it needs is an official Termux package, so nothing is compiled by hand and no root is needed: `nginx`, `cloudflared`, `nodejs-lts`, `npm`, `termux-services`, `termux-tools` and `cronie`.

**Open a new Termux session when it is done.** The `sv` commands find the services through `SVDIR`, which the profile sets, and the profile is only read when a shell starts. A shell that was open before the packages were installed does not know where the services are, and says `unable to change to service directory`. A new session fixes it. The same is true after the setup is run again later.

#### 4. Two settings that only you can make

- **Turn off the battery optimisation.** In the Android settings: *Apps → Termux → Battery → Unrestricted*. Without this, Android stops the background services when the phone is idle and the site goes down. This is the single most common reason a Termux server stops working.
- **Put the Cloudflare Tunnel token in place.** The token goes into `~/.cloudflared/token`, and the tunnel has to point at `http://localhost:8080`. The script prints the exact commands.

#### 5. Check that it works

```bash
curl -s http://localhost:8080/ | head -5
curl -s -o /dev/null -w 'login %{http_code}\n' http://localhost:8080/login/
curl -s http://localhost:8080/login/api/health
sv status vidix-nginx vidix-localshare vidix-login vidix-cloudflared crond
cat $PREFIX/var/log/sv/vidix-nginx/current
crontab -l
```

The `crontab -l` should show the watchdog job, and `crond` should be up. If `crond` is not running, the watchdog service still does the work, so the site is looked after either way.

#### What is different on Android, and why

- **No root and no systemd.** Everything lives inside the Termux prefix, which the Termux user owns. The services are runit services instead of systemd units, and `scripts/platform.sh` is the one place that knows which kind of machine it is on. The deploy script and the watchdog work the same way on both.
- **nginx listens on port 8080.** Android does not let an ordinary app bind a port below 1024, so port 80 is not available without root. The Cloudflare Tunnel points at `http://localhost:8080` instead.
- **The Pi answers on port 8080 as well.** The tunnel sends everything to one address, and that address is written down once for the whole tunnel, not once for each machine. Since the phone cannot use port 80, the address of the tunnel has to be `http://localhost:8080`, and for that to work on the Pi too, the Pi has to answer on 8080 as well. `setup.sh` adds it to the shared nginx configuration, next to the port 80 it already had. Without it, a tunnel with the phone as a second replica answers with a bad gateway, because one of the two machines cannot be reached.
- **The nginx configuration is written by the setup script.** The one the package installs has a server block of its own that would answer on the same port, and a package upgrade would put it back. The script writes its own file instead and turns the package service off.
- **The watchdog runs from cron and from a service.** Android has no systemd timers, so the `cronie` package provides the cron daemon as a runit service, and a crontab runs the watchdog every five minutes. The same script also runs in a loop inside a runit service, so the watchdog still works if the crontab is ever lost. The script takes a lock, so the two never work at the same time.
- **Termux:Boot brings it back.** The script in `~/.termux/boot/00-vidix` takes a wake lock and starts the runit supervisor, which then starts every enabled service when the phone restarts.
- **The service names carry a prefix.** They are `vidix-nginx`, `vidix-localshare`, `vidix-deploy-hook`, `vidix-watchdog` and `vidix-cloudflared`, so they cannot collide with the names the Termux packages bring. `sv-enable` and `sv-disable` are the commands to use, not `sv enable` and `sv disable`. The cron daemon is the one that keeps the name of its package, `crond`, because the package brings the service itself.
- **The tunnel service is written by the setup script.** The `cloudflared` package does not always bring a service of its own — version 2026.6.1 installs the program and nothing else — so the setup writes one, the same way it writes its own nginx configuration. The update check is turned off in it, because otherwise the program replaces its own file with a Linux build that cannot run on Android.
- **A new service is waited for.** The runit supervisor does not watch the service folder for changes; it looks through it every few seconds, and only then does the `supervise` folder appear that `sv up` needs. The setup waits for that before it starts a service, so a service that was just written starts as reliably as one that was there already.

#### Updating it later

The same command as on the Pi:

```bash
cd ~/vidi-x-emulator && bash scripts/deploy.sh
```

#### The risks of a phone

The battery is the first one: it sits at a high charge for months, and it wears out. The charge limit in the Samsung battery settings helps, and the phone should be on a charger that cannot do damage. Heat is the second one, so it should be somewhere with air around it. A phone that is already used as a daily driver is a bad host, because a reboot, an update, or a battery swap takes the site down.

### What the sharing pages need

LocalShare and TextShare group the devices by their public IP, which they read from the `CF-Connecting-IP` and `X-Forwarded-For` headers that the Cloudflare Tunnel sets. Behind the tunnel, every device on the same home network shares one public IP and therefore lands in the same room. Without the tunnel the relay falls back to the address of the connection, which is a different local address for every device, and each device ends up in a room of its own. The same room code can be typed in on every device instead, which works either way.

## Development

```bash
npm install --legacy-peer-deps
npm run dev
```

To additionally compile the starter, its exports, the C++ quiz/gyro/bridge, the multiplayer example, and the C++ skill's starter and peripheral integration with a locally installed Arduino CLI, install the ESP32 board package and the LovyanGFX and FastLED libraries, then run:

```bash
ARDUINO_CLI=arduino-cli npm test
```

The optional compile test defaults to `esp32:esp32:esp32wrover`; set `ARDUINO_FQBN` to use another installed ESP32 Wrover board definition. This verifies compilation, not operation on a physical device.
