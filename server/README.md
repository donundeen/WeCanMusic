# Raspberry Pi Server

The Raspberry Pi Server does these things:

- Runs a WiFI access point which all devices can connect to, so an internet connection isn't needed
- Sends out Note List information to all the devices, so they play from the same selection of notes. This note list can come from a score that plays on its own, or from a web app where the use can trigger chord changes in real time
- Run a Web Server, which provides

  - score editing and playing interface
  - live chord change selection
  - control configuration of individual devices.
- Runs a local MIDI synth, which can play notes sent from networked devices, or can process raw sensor values from devices that can't create their own MIDI notes. These notes can be played from the Rpi's audio out, a USB Midi Cable, or through a bluetooth speaker
- Can send raw MIDI notes to hardware synths connected via USB->MIDI interfaces.

## Server administration

Start the server with `node conductor.node.js`. Open **Server admin** above MIDI Synth or visit `/admin.html`. The page is available in both conductor layouts. On the server itself, use `localhost` or `127.0.0.1` for direct access. For a remote browser, enter the token generated on the server in `configs/admin.token`. Setting the environment variable `WCM_ADMIN_TOKEN` replaces the generated token. Use HTTPS or an SSH tunnel on untrusted networks.

The default beside each field includes the base configuration, the machine configuration, the environment configuration and launch arguments, in that order. **Save changes** writes only differences to `configs/admin.overrides.json`. Those overrides take precedence over all four sources. Click **Restore** beside an individual setting and save to return it to the underlying default.

**Restart conductor** briefly interrupts playback and disconnects browser clients. A parent Node process waits for the conductor to exit before starting the replacement with the original arguments. Reload open music pages after restart. When changing the web port or protocol, follow the new address shown on the admin page. If the server becomes unreachable, move `configs/admin.overrides.json` aside and start the server again.

- The web port also accepts WebSocket connections. A different WebSocket port adds a dedicated listener. HTTPS requires a matching key and certificate in `cert/key.pem` and `cert/cert.pem`.
- `midiOutPortname` accepts `all` or a JSON array of case-insensitive regular expressions such as `["FLUID", "USB"]`. Playback waits for every pattern in `midiWaitForPortnames` to match an enabled output. Use `false` or `[]` to skip waiting. The admin page remains available while waiting.
- `quantizeTime` accepts an array of note lengths. Use `[]` for immediate playback.
- `performanceList` sets OSC selection order and spoken names for existing performance files. If none match, selection uses the full folder. The browser always lists all performances.
- `UDPSendMidiNote` is stored for compatibility. The current sender uses `UDPSendMidiMakenote` for note events and `UDPSendNoteList` for harmony lists.

## Moving music between conductors

Use **Download** beside a score, performance, or SoundFont to save the selected file. A performance stores references to its score and SoundFont. Download those files separately and upload them to the destination before loading the performance. Keep the filenames so the references still work.

Use **Upload** beside the corresponding selector. The file appears in the list without switching the current selection. Score and performance uploads accept up to 10 MiB each. Existing files are preserved. If a name is already in use, rename the uploaded copy or the existing file before trying again.

## Drawbox instruments

Click **+ Add Drawbox Instrument** in the conductor. Draw with a mouse, stylus, or finger. Each column from 0 through 1024 holds one value, from 0 at the bottom to 1024 at the top. Dragging fills the columns in between. Drawing over an existing column replaces its value. Empty columns send no readings.

Drawboxes loop on the server even when the score is stopped. The vertical line shows the current column. A loop defaults to one four-beat measure. Set **Measures** and **Beats** to change its length. For example, one measure plus two beats takes three seconds at 120 BPM. **Start All** starts every drawbox together from X = 0, including ones already playing. **Stop All** stops and rewinds them together. Each drawbox has its own **Start** and **Stop** buttons. Stop rewinds that drawing to X = 0. Its playback setting is saved with the performance. The score transport can play, pause or stop independently while you change chords live in AIselector. Tempo changes preserve progress.

The sensor uses the current harmony, MIDI range and movement of the line to generate notes. Try a rising and falling line to hear changes in pitch and velocity. The active performance saves the drawings, loop lengths and MIDI controls automatically. **Clear** erases a drawing. **Delete Instrument** deletes the instrument from the performance.

## MIDI Synth controls

**Server admin → MIDI and playback → startFluidSynth** defaults to enabled. At startup the conductor restores the performance and starts a stopped FluidSynth with the selected SoundFont before initializing MIDI. Disable this setting for manual startup. It does not stop an existing synth or continuously relaunch one you stop. If `midiWaitForPortnames` requires FluidSynth, playback waits for it even with automatic startup disabled.

Both conductor pages have a collapsible **MIDI Synth** panel above the instruments. Its header shows FluidSynth status even when collapsed. The server checks every five seconds while a client is connected. Running means a process or service is active. It does not verify audible output.

**Stop FluidSynth** stops the running synth without changing the performance or its SoundFont. Use **Restart FluidSynth** to start it again. A service configured to restart automatically may come back on its own.

**Restart FluidSynth** appears when the server finds an executable or a managed service. It starts a stopped synth or briefly interrupts a running one. The conductor reconnects MIDI and restores instrument programs. The web page remains available while the conductor waits for required MIDI ports.

- On Raspberry Pi Linux the conductor checks the user and system `fluidsynth.service` units. The conductor account needs permission to restart the relevant unit without a password prompt.
- On macOS the conductor checks the user's `homebrew.mxcl.fluidsynth` launchd job. Set `fluidLaunchLabel` for a different GUI job label. It also checks both standard Homebrew executable locations.
- For a standalone installation, set `fluidPath` and `soundfont` in the machine configuration. The conductor replaces a single running FluidSynth process owned by its user, using the configured SoundFont and `fluidArgs`. It refuses to stop multiple instances. The standalone defaults use CoreAudio and CoreMIDI on Mac, PulseAudio and ALSA sequencer on Linux. The conductor appends the SoundFont path. On Linux it adds `-i`. On macOS it keeps a private input pipe open so the synth stays running while the conductor is active. See the [FluidSynth command-line options](https://manpages.debian.org/bookworm/fluidsynth/fluidsynth.1.en.html) and [MIDI driver settings](https://www.fluidsynth.org/wiki/settings/midi/).

At startup and on **Restart FluidSynth**, the conductor checks for a readable SF2 or SF3 file when FluidSynth is installed. It checks service arguments and environment files first, then Linux defaults such as `/etc/default/fluidsynth` (`SOUND_FONT`), user settings such as `~/.fluidsynth` (`load`), and system or package configuration such as `/etc/fluidsynth.conf` and `/opt/homebrew/etc/fluidsynth.conf`. See [FluidSynth’s configuration file lookup](https://github.com/FluidSynth/fluidsynth/blob/master/src/bindings/fluid_cmd.c).

The discovered path supplies the preset list and standalone launches. If no usable path is found, the conductor uses `soundfont` from its own configuration. The lookup reads literal paths without executing shell expressions or modifying configuration files.

The restart command is available to clients connected to the conductor WebSocket. Use a trusted network.

## Score looping

The last measure is reserved for `tostart`. The editor keeps it after all editable measures, including empty ones. For example, a four-measure score ends with `5:1 tostart` in the file. Playback goes directly from measure 4 beat 4 to measure 1 beat 1.

## Score tempo

The conductor saves the tempo on the first line of the score file, for example `# bpm: 120`. The editor shows only the measures. Changing BPM or tapping a tempo updates the active score, and duplicating a score copies its tempo.

A score’s BPM takes precedence over the performance and session settings. Performances that share a score also share its tempo. Duplicate the score if you need a different tempo for another performance.

Older scores without a BPM line keep the live tempo when selected directly. Loading them through a performance or restarting uses the performance or session tempo. Editing the score or changing BPM adds the header.

## RPI Setup

- Get a Pi. I use a Pi4, but you can probably use a pi 3

try installing the the latest img file for the WeCanMusic server, here:
https://drive.google.com/file/d/1BpK8xNUTFqRBdYjhz0Nw-2aI-1M7PVTC/view?usp=sharing

If that doesn't work try the instructions below.

Fair warning: getting all the audio/midi synth/systemd/node/npm/etc working is a bit of a pain. I try to keep these instructions up to date, but I'm always learning better ways to set things up.

# Update and upgrade

```
sudo apt update
sudo apt upgrade
```

# All the apt installs together (except node):
```
sudo apt install -y git ca-certificates curl gnupg pulseaudio pulseaudio-module-bluetooth  fluidsynth libcap2-bin
```

# Install Git
```
sudo apt install -y git
```

# PiJuice Setup

Do this only if you're using a PiJuice:

https://www.pishop.ca/product/pijuice-hat-a-portable-power-platform-for-every-raspberry-pi/

`sudo apt-get install -y pijuice-base`


# Install Node & npm

[https://pimylifeup.com/raspberry-pi-nodejs/](https://pimylifeup.com/raspberry-pi-nodejs/)
```

sudo apt install -y ca-certificates curl gnupg

curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | sudo gpg --dearmor -o /usr/share/keyrings/nodesource.gpg

NODE_MAJOR=20

echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" | sudo tee /etc/apt/sources.list.d/nodesource.list

sudo apt update

sudo apt install -y nodejs build-essential
```
# Setup dependencies

```
sudo apt install -y pulseaudio pulseaudio-module-bluetooth`
sudo apt install -y alsa-utils libasound2-plugins
sudo apt install -y libasound2-dev
```
# Set priority level for audio
```
sudo groupadd audio
sudo usermod -a -G audio pi
```
``` sudo nano /etc/security/limits.d/audio.conf```
add lines:
``` 
@audio   -  rtprio     95
@audio   -  memlock    unlimited
```



# Install FluidSynth

```
sudo apt install -y fluidsynth
```

## Make sure the right audio device is selected
```
sudo nano /boot/firmware/config.txt
```
```
[all]
# Some magic to prevent the normal HAT overlay from being loaded
dtoverlay=
# And then choose one of the following, according to the model:
dtoverlay=rpi-codeczero
dtoverlay=rpi-dacplus
dtoverlay=rpi-dacpro
dtoverlay=rpi-digiampplus
```
```
sudo reboot -H now
```
then
```
sudo raspi-config
```
System->Audio -> 2 RPi DigiAMP+


## edit service to tie to pulseaudio:
```
sudo nano /usr/lib/systemd/user/fluidsynth.service

[Unit]
After=pulseaudio.service
PartOf=pulseaudio.service
```

## edit fluidsynth startup settings:
```
sudo nano /etc/default/fluidsynth
```
```
# Mandatory parameters (uncomment and edit)
#SOUND_FONT=/usr/share/sounds/sf3/default-GM.sf3
SOUND_FONT='/home/pi/wecanmusic/server/soundfonts/FluidSynthDefaultSoundfont.sf2'

# Additional optional parameters (may be useful, see 'man fluidsynth' for further info)
#OTHER_OPTS='-a alsa -m alsa_seq -p FluidSynth\ GM -r 48000'
OTHER_OPTS='-a pulseaudio'
```

# reboot and confirm

```
sudo reboot
```

```
systemctl --user status fluidsynth
```

There shouldn't be any error messages.


# now install alsa

```
sudo apt install -y alsa-utils libasound2-plugins libasound2-dev
```

# Clone Repo

pull only, no need to create ssh key
```
git clone https://github.com/donundeen/WeCanMusic.git
```

## Lowercase the name (until I fix a few bugs)

```
mv WeCanMusic wecanmusic
```

# Setup App

```
cd ~/wecanmusic/server
npm install
chmod a+x hotspotup.sh
```


## Create machine-specific config file

```
cd ~/wecanmusic/server
cp env.config.js.template env.config.js
```

## edit env.config.js as appropriate

change env value from “mac” to “rpi”

add line
```
    "scorename" : "simplescore.txt" // default score to start with since this score already exists in the repo
```

# Get Soundfonts
[TBD]

Soundfont files are too large to put in the Repo, so you need to find them and install them separately.

Copy .sf2 or .sf3 files into `soundfonts` or its subfolders. Open **MIDI Synth** to rescan and select a file. The conductor refreshes instrument presets and saves the relative path in the active performance. Loading the performance restores its choice, overriding the machine default. Older performances adopt the current bank when first opened. Keep the same relative paths when moving performances between computers.

Standalone FluidSynth restarts when switching banks. Managed services need the [FluidSynth command server](https://www.fluidsynth.org/wiki/settings/shell/) enabled with `-s`. The conductor connects to localhost on port 9800 unless you set `fluidShellPort`. Restrict access to that port to the local machine. Without FluidSynth, the selector still updates presets and saves the choice.



# Fix some permissions

```
sudo apt-get install -y libcap2-bin
sudo setcap cap_net_bind_service=+ep `readlink -f \`which node\`` 
```


# Try Running It
```
sudo reboot
```

```
cd ~/wecanmusic/server
node conductor.node.js
```

should see no errors or anything else.

If fluidsynth is working, it should play a few notes when you run the conductor.node.js command, and whenever you boot the machine.

# Setup networking: hotspot and internet access

The Hotspot mode runs a local wifi access point that all your instruments, and any control interfaces, ipads, etc can connect to. You need it running to run wecanmusic and have it do stuff.

The internet access mode is for getting code updates.

```
sudo nmcli con add con-name hotspot ifname wlan0 type wifi ssid "wecanmusic_friends"
sudo nmcli con modify hotspot wifi-sec.key-mgmt wpa-psk
sudo nmcli con modify hotspot 802-11-wireless.mode ap 802-11-wireless.band bg ipv4.method shared
sudo nmtui
```
change the wecanmusic_friends security to “None” - no password

change IPv4 Configuration:

Shared

addresses: 10.0.0.1/24

change the preconfigured connection name to mediawifi (or whatever you want)

switch back and forth between hotspot and internet access with
note: you might have a different connection name than "mediawifi"
```
# get internet access
nmcli con down hotspot
nmcli con up mediawifi

# run hotspot for wecanmusic
nmcli con down mediawifi
nmcli con up hotspot
```

# Setup Systemd

So wecanmusic runs at startup
```
sudo cp ~/wecanmusic/server/units/wecanmusic.service /lib/systemd/user/
sudo systemctl daemon-reload
systemctl --user enable wecanmusic.service 
```

check if it works:
```
systemctl --user status wecanmusic.service
```

### Server logs

In Server admin → Diagnostics, enable `db.logToFile` and set `db.logFileName`
(default `conductor.log`). Save and restart the conductor. File logging is off
by default. When enabled, the server appends timestamped debug messages to
`logs/` using the same filters and levels as the console, even when
`db.active` is off. Browser messages stay in the browser.

Expand **Server logs** to view or delete files. Choose **Show latest** to
refresh the open file or **Load earlier entries** to read older messages.
Deleting the active file starts a fresh one. Logs grow until you delete them.
