# dotfiles

## setup symlinks

```sh
stow --restow git nvim pi ...
```

## Pi coding agent

`PI_CODING_AGENT_DIR` and `PI_CODING_AGENT_SESSION_DIR` are set in `zsh/.zshenv`:

- Shared config lives in `~/.config/pi` (stowed from the `pi` package): `settings.json`, `models.json`, `extensions/`, `agents/`, `prompts/`.
- Device-local files stay in `~/.config/pi` but are not stowed: `auth.json`, `models-store.json`, `bin/`.
- Sessions live in `~/.local/state/pi/sessions`.

## Setup per OS

```sh
stow --restow linux
# or
stow --restow macos
```

## Homebrew

Handle brew dependencies, found in this [post](https://apple.stackexchange.com/questions/101090/list-of-all-packages-installed-using-homebrew/256269#256269)

```sh
$ cd ~/dotfiles/macos-brew/
# creates Brewfile in the current directory from currently-installed packages
$ brew bundle dump
# edit Brewfile
# install everything from the Brewfile
$ brew bundle
```

## GNOME settings (Linux)

These live in dconf, so stow doesn't cover them. See what's set with `dconf dump /`.

```sh
keys=org.gnome.settings-daemon.plugins.media-keys
paths=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
```

### Keyboard

Cmd acts as Ctrl, Caps acts as Super, and the keypad always types digits.

```sh
gsettings set org.gnome.desktop.input-sources xkb-options "['lv3:ralt_switch', 'kpdl:dot', 'altwin:ctrl_win', 'numpad:mac', 'caps:super']"
gsettings set org.gnome.mutter overlay-key ''                         # tapping Caps does nothing
gsettings set org.gnome.shell.keybindings toggle-quick-settings "[]"  # frees Caps+S
gsettings set org.gnome.shell.keybindings toggle-message-tray "[]"    # frees Caps+M
```

Undo:

```sh
gsettings set org.gnome.desktop.input-sources xkb-options "['lv3:ralt_switch', 'kpdl:dot', 'altwin:ctrl_win']"
gsettings set org.gnome.mutter overlay-key 'Super_L'
gsettings reset org.gnome.shell.keybindings toggle-quick-settings
gsettings reset org.gnome.shell.keybindings toggle-message-tray
```

### Shortcuts

| Keys | Action |
| --- | --- |
| Cmd+Space | rofi menu (`custom0`) |
| Caps+S | rofi snippets (`custom3`) |
| Caps+Enter | Tactile grid |
| Caps+M | toggle left monitor between PC and Mac (`custom4`, `monitors`) |

```sh
gsettings set $keys.custom-keybinding:$paths/custom0/ name 'rofi'
gsettings set $keys.custom-keybinding:$paths/custom0/ command 'rofi -show drun -normal-window'
gsettings set $keys.custom-keybinding:$paths/custom0/ binding '<Control>space'

gsettings set $keys.custom-keybinding:$paths/custom3/ name 'rofi snippets'
gsettings set $keys.custom-keybinding:$paths/custom3/ command "$HOME/.local/bin/rofi-snippets"
gsettings set $keys.custom-keybinding:$paths/custom3/ binding '<Super>s'

gsettings set $keys.custom-keybinding:$paths/custom4/ name 'monitors toggle'
gsettings set $keys.custom-keybinding:$paths/custom4/ command "$HOME/.local/bin/monitors"
gsettings set $keys.custom-keybinding:$paths/custom4/ binding '<Super>m'

dconf write /org/gnome/shell/extensions/tactile/show-tiles "['<Super>Return']"
```

On a new machine, also add each `custom*` path to the `custom-keybindings` list:

```sh
gsettings get $keys custom-keybindings
gsettings set $keys custom-keybindings "['$paths/custom0/', '$paths/custom3/', '$paths/custom4/']"  # include any others from the line above
```

Undo:

```sh
gsettings set $keys.custom-keybinding:$paths/custom0/ command 'rofi -show run -normal-window'
gsettings set $keys.custom-keybinding:$paths/custom3/ binding '<Control><Shift>space'
dconf write /org/gnome/shell/extensions/tactile/show-tiles "['<Control>Return']"
```

### Windows

rofi needs `-normal-window` to get keyboard focus, which also means GNOME places it, so GNOME has to do the centring. This applies to every new window.

Grand Theft Focus lets launched apps take focus. Install it from [extensions.gnome.org](https://extensions.gnome.org/extension/5410/grand-theft-focus/).

```sh
gsettings set org.gnome.mutter center-new-windows true
```

Undo:

```sh
gsettings set org.gnome.mutter center-new-windows false
gnome-extensions disable grand-theft-focus@zalckos.github.com
```

### Tactile font

Tactile has no font setting, so this edits its stylesheet. Updating Tactile will probably undo it, so rerun this afterwards.

```sh
css=~/.local/share/gnome-shell/extensions/tactile@lundal.io/stylesheet.css
grep -q 'font-family' "$css" || sed -i '/^\.name {/a\    font-family: "Iosevka Term";' "$css"
gnome-extensions disable tactile@lundal.io && gnome-extensions enable tactile@lundal.io
```

Undo:

```sh
sed -i '/font-family: "Iosevka Term";/d' "$css"
gnome-extensions disable tactile@lundal.io && gnome-extensions enable tactile@lundal.io
```

### Wallpaper

One image per monitor, joined side by side (6144x1728). The image isn't in this repo; it lives in `~/.local/share/backgrounds/`, with its credits next to it.

```sh
gsettings set org.gnome.desktop.background picture-uri "file://$HOME/.local/share/backgrounds/barbican-dual.png"
gsettings set org.gnome.desktop.background picture-uri-dark "file://$HOME/.local/share/backgrounds/barbican-dual.png"
gsettings set org.gnome.desktop.background picture-options spanned
```

Undo:

```sh
gsettings set org.gnome.desktop.background picture-uri "file://$HOME/.local/share/backgrounds/2021-04-25-18-54-27-ivan-bandura-ro9Ij1J5KA4-unsplash.jpg"
gsettings set org.gnome.desktop.background picture-uri-dark "file://$HOME/.local/share/backgrounds/2023-12-05-11-57-50-codioful-formerly-gradienta-LeG68PrXA6Y-unsplash.jpg"
gsettings set org.gnome.desktop.background picture-options zoom
```

## Not in this repo

- `~/.config/snippets.env`: personal values for rofi snippets. Set `SNIPPET_NAME`, `SNIPPET_PHONE` and `SNIPPET_EMAIL`. This repo is public, so keep it out.
- Iosevka Term: kitty and rofi use it. On Linux it's in `~/.local/share/fonts/IosevkaTerm`, from the [Iosevka releases](https://github.com/be5invis/Iosevka/releases).