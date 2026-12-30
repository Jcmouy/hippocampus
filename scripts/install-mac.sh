#!/bin/bash
# Hippocampus guided installer for macOS.
#
# Paste this one line into Terminal:
#   curl -fsSL https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-mac.sh | bash
# or, from a clone of the repo:
#   bash scripts/install-mac.sh
#
# It asks a few questions (language, the name Claude calls you, the vault folder, a desktop icon, Obsidian or not),
# shows the plan, and only after a yes installs what is missing: Apple's command line tools (for Git), Node.js
# (with Homebrew when it is there, otherwise the official build into ~/.local/share, so no administrator password is
# needed), Claude Code (its official installer), the Hippocampus plugin, Obsidian if wanted, and creates the vault.
# It never signs in for you. Safe to run again. Everything it prints also goes to ~/hippocampus-install.log.
#
# Everything runs inside main, which is called on the last line, so a download cut short runs nothing. Testing
# only: HIPPO_MARKETPLACE points the plugin install at another marketplace, and HIPPO_TTY reads the answers from
# another file than /dev/tty.

main() {
  MARKET="Jcmouy/hippocampus"
  [ -n "${HIPPO_MARKETPLACE:-}" ] && MARKET="$HIPPO_MARKETPLACE"
  NODE_NEEDED=22
  LOG="$HOME/hippocampus-install.log"
  LOCALBIN="$HOME/.local/bin"
  ES=0

  if [ "$(uname)" != "Darwin" ]; then
    echo "Este instalador es para Mac. / This installer is for macOS."
    return 1
  fi
  # The answers come from the keyboard even when the script itself arrives through a pipe (curl | bash).
  if ! exec 3<"${HIPPO_TTY:-/dev/tty}"; then
    echo "Abra Terminal y pegue la linea de instalacion ahi. / Open Terminal and paste the install line there."
    return 1
  fi
  exec > >(tee -a "$LOG") 2>&1
  export PATH="$LOCALBIN:$PATH"
  [ -x /opt/homebrew/bin/brew ] && export PATH="/opt/homebrew/bin:$PATH"

  echo ""
  c 36 "  Hippocampus"
  c 36 "  Memoria para Claude Code / Memory for Claude Code"
  echo ""

  # ---- 1. Questions ----
  echo "  1) Español   2) English   3) Otro idioma / Another language"
  ask "Idioma de las notas / Notes language" "1"
  NOTES="Spanish"
  case "$(lower "$A")" in
    2*|en*|ingl*) NOTES="English" ;;
    3*|otro*|other*)
      NOTES=""
      while [ -z "$NOTES" ]; do
        ask "Nombre del idioma en inglés, por ejemplo Portuguese / Language name in English, for example Portuguese" ""
        if [ "${#A}" -le 30 ] && printf '%s' "$A" | grep -Eq '^[A-Za-z][A-Za-z()-]*( [A-Za-z()-]+)?$'; then NOTES="$A"; fi
      done ;;
  esac
  [ "$NOTES" = "Spanish" ] && ES=1

  NAME=""
  i=0
  while [ $i -lt 3 ] && [ -z "$NAME" ]; do
    i=$((i + 1))
    ask "$(t "¿Cómo quiere que Claude le llame? (por ejemplo Ana o Dr. Pérez; Enter para omitir)" "What should Claude call you? (for example Ana or Dr. Lee; Enter to skip)")" ""
    [ -z "$A" ] && break
    if good_name "$A"; then NAME="$A"; else warn "Use solo letras (con espacios, puntos o guiones), hasta cinco palabras." "Use letters only (with spaces, dots or hyphens), up to five words."; fi
  done

  ABOUT=""
  i=0
  while [ $i -lt 3 ] && [ -z "$ABOUT" ]; do
    i=$((i + 1))
    ask "$(t "En una línea, ¿a qué se dedica? (por ejemplo: estudio jurídico de derecho laboral; Enter para omitir)" "In one line, what is your work? (for example: labor law firm; Enter to skip)")" ""
    [ -z "$A" ] && break
    if good_about "$A"; then ABOUT="$A"; else warn "Use una sola línea de palabras, hasta 120 letras, sin enlaces." "Use one line of words, up to 120 characters, with no links."; fi
  done

  DEFAULT="$HOME/brain"
  VAULT=""
  while [ -z "$VAULT" ]; do
    ask "$(t "Carpeta donde se guardan las notas" "Folder for the notes")" "$DEFAULT"
    v="$(full_path "$A")"
    case "$v" in
      *"/Library/Mobile Documents/"*|*"/Library/CloudStorage/"*|*"/iCloud Drive"*|*"/Dropbox/"*|*"/OneDrive"*|*"/Google Drive/"*)
        warn "Esa carpeta se sincroniza con la nube. Elija una fuera de iCloud, Dropbox, OneDrive o Google Drive: la sincronización puede romper la memoria y subiría las notas." "That folder syncs to the cloud. Pick one outside iCloud, Dropbox, OneDrive or Google Drive: syncing can break the memory and would upload the notes."
        continue ;;
    esac
    VAULT="$v"
  done

  REPLY_LANG=0
  if [ "$NOTES" != "English" ]; then
    yesno "¿Claude responde siempre en español?" "Should Claude always answer in $NOTES?" y && REPLY_LANG=1
  fi

  ICON=0
  WORK=""
  say "   Un ícono Claude en el escritorio abre Claude sin escribir comandos. Si arrastra sobre él la carpeta de un cliente, Claude se abre en esa carpeta, y cada carpeta queda como un asunto aparte en la memoria." "   A Claude icon on the desktop opens Claude without typing commands. Drop a client's folder on it and Claude opens in that folder; each folder is kept as its own matter in the memory."
  if yesno "¿Crear el ícono Claude en el escritorio?" "Create the Claude icon on the desktop?" y; then
    ICON=1
    ask "$(t "Carpeta en la que trabaja Claude al abrirlo con doble clic" "Folder Claude works in when opened with a double-click")" "$HOME/Documents"
    WORK="$(full_path "$A")"
  fi

  WANT_OBSIDIAN=0
  if [ -z "$(obsidian_app)" ]; then
    yesno "¿Instalar Obsidian para leer y editar las notas?" "Install Obsidian to read and edit the notes?" y && WANT_OBSIDIAN=1
  fi

  # ---- 2. The plan ----
  NODE_OK=0; [ "$(node_major)" -ge "$NODE_NEEDED" ] && NODE_OK=1
  GIT_OK=0; git_ready && GIT_OK=1
  CLAUDE_OK=0; command -v claude >/dev/null 2>&1 && CLAUDE_OK=1
  BREW=0; command -v brew >/dev/null 2>&1 && BREW=1
  step "Esto es lo que voy a hacer" "This is what I will do"
  [ $GIT_OK = 0 ] && say "   - Instalar las herramientas de línea de comandos de Apple (traen Git; macOS abre una ventana para confirmarlo)" "   - Install Apple's command line tools (they bring Git; macOS opens a window to confirm)"
  if [ $NODE_OK = 0 ]; then
    if [ $BREW = 1 ]; then say "   - Instalar Node.js con Homebrew (lo usa la memoria)" "   - Install Node.js with Homebrew (the memory runs on it)"
    else say "   - Instalar Node.js en ~/.local, sin contraseña de administrador (lo usa la memoria)" "   - Install Node.js into ~/.local, with no administrator password (the memory runs on it)"; fi
  fi
  [ $CLAUDE_OK = 0 ] && say "   - Instalar Claude Code con su instalador oficial" "   - Install Claude Code with its official installer"
  if [ $NODE_OK = 0 ] || [ $CLAUDE_OK = 0 ]; then say "   - Agregar ~/.local/bin a los comandos de Terminal (en $(profile_file), si falta)" "   - Add ~/.local/bin to Terminal's commands (in $(profile_file), if missing)"; fi
  say "   - Instalar o actualizar el plugin Hippocampus" "   - Install or update the Hippocampus plugin"
  say "   - Crear la memoria en $VAULT (no se pisa nada que ya exista)" "   - Create the memory in $VAULT (nothing already there is overwritten)"
  if [ $ES = 1 ]; then say "   - Notas en: español" ""; else say "" "   - Notes in: $NOTES"; fi
  [ -n "$NAME" ] && say "   - Claude le llamará: $NAME" "   - Claude will call you: $NAME"
  [ -n "$ABOUT" ] && say "   - Su trabajo, para Claude: $ABOUT" "   - Your work, for Claude: $ABOUT"
  [ $REPLY_LANG = 1 ] && say "   - Claude responde siempre en español" "   - Claude always answers in $NOTES"
  [ $ICON = 1 ] && say "   - Ícono Claude en el escritorio, que abre Claude en $WORK" "   - Claude icon on the desktop, opening Claude in $WORK"
  if [ $WANT_OBSIDIAN = 1 ]; then say "   - Instalar Obsidian y dejar la memoria abierta en él" "   - Install Obsidian and have it open the memory"
  elif [ -n "$(obsidian_app)" ]; then say "   - Dejar la memoria abierta en Obsidian" "   - Have Obsidian open the memory"; fi
  if ! yesno "¿Seguimos?" "Go ahead?" y; then say "Listo, no se cambió nada." "OK, nothing was changed."; return 0; fi

  # ---- 3. Git (Apple's command line tools) ----
  if [ $GIT_OK = 0 ]; then
    step "Git" "Git"
    xcode-select --install >/dev/null 2>&1
    say "   macOS abrió una ventana para instalar las herramientas de línea de comandos: pulse Instalar. Espero a que termine (puede tardar unos minutos)." "   macOS opened a window to install the command line tools: click Install. I will wait until it finishes (it can take a few minutes)."
    n=0
    while ! git_ready && [ $n -lt "${HIPPO_GIT_WAIT:-180}" ]; do sleep 10; n=$((n + 1)); done
    if ! git_ready; then
      warn "Las herramientas todavía no están. Cuando termine la ventana de Apple, vuelva a correr el instalador." "The tools are not there yet. When Apple's window finishes, run the installer again."
      return 1
    fi
  fi
  good "Git listo" "Git ready"

  # ---- 4. Node.js ----
  if [ $NODE_OK = 0 ]; then
    step "Node.js" "Node.js"
    if [ $BREW = 1 ]; then brew install node; else install_node; fi
    hash -r
    if [ "$(node_major)" -lt "$NODE_NEEDED" ]; then
      warn "Node.js $NODE_NEEDED o más nuevo no aparece todavía. Cierre Terminal, ábralo de nuevo y vuelva a correr el instalador." "Node.js $NODE_NEEDED or newer is not there yet. Quit Terminal, open it again and run the installer again."
      return 1
    fi
  fi
  good "Node.js $(node -v)" "Node.js $(node -v)"

  # ---- 5. Claude Code ----
  if [ $CLAUDE_OK = 0 ]; then
    step "Claude Code" "Claude Code"
    curl -fsSL https://claude.ai/install.sh | bash
    hash -r
    if ! command -v claude >/dev/null 2>&1; then
      warn "Claude Code no aparece todavía. Cierre Terminal, ábralo de nuevo y vuelva a correr el instalador." "Claude Code is not there yet. Quit Terminal, open it again and run the installer again."
      return 1
    fi
  fi
  add_to_profile
  good "Claude Code $(claude --version 2>/dev/null)" "Claude Code $(claude --version 2>/dev/null)"

  # ---- 6. The plugin ----
  step "Plugin Hippocampus" "Hippocampus plugin"
  IS_DEFAULT=0; [ "${VAULT%/}" = "$DEFAULT" ] && IS_DEFAULT=1
  if [ -n "$(plugin_field installPath)" ]; then
    HAD=1
    claude plugin marketplace update hippocampus >/dev/null 2>&1
    claude plugin update hippocampus@hippocampus >/dev/null 2>&1
  else
    HAD=0
    if [ $IS_DEFAULT = 1 ]; then out="$(claude plugin install hippocampus --marketplace "$MARKET" --json 2>&1)"
    else out="$(claude plugin install hippocampus --marketplace "$MARKET" --json --config "vault=$VAULT" 2>&1)"; fi
    if [ $? -ne 0 ]; then warn "No se pudo instalar el plugin:" "The plugin could not be installed:"; echo "$out"; return 1; fi
  fi
  if [ $HAD = 1 ] && [ $IS_DEFAULT = 0 ]; then
    printf '{"vault": %s}' "$(json_string "$VAULT")" | claude plugin configure hippocampus@hippocampus --values-stdin >/dev/null 2>&1
  fi
  PLUGIN_DIR="$(plugin_field installPath)"
  if [ -z "$PLUGIN_DIR" ]; then warn "El plugin no aparece instalado. Revise $LOG" "The plugin does not show as installed. See $LOG"; return 1; fi
  good "Hippocampus $(plugin_field version)" "Hippocampus $(plugin_field version)"

  # ---- 7. The vault ----
  step "La memoria" "The memory"
  set -- "$PLUGIN_DIR/bin/hippo.js" init "$VAULT" --language "$NOTES" --no-install
  [ -n "$NAME" ] && set -- "$@" --name "$NAME"
  [ -n "$ABOUT" ] && set -- "$@" --about "$ABOUT"
  init_out="$(node "$@" 2>&1)"
  if [ $? -ne 0 ]; then warn "No se pudo crear la memoria:" "The memory could not be created:"; echo "$init_out"; return 1; fi
  # A vault that already had a settings file: the choices it does not have yet are added; the ones it has stay.
  patch="{\"sleep\":{\"language\":$(json_string "$NOTES")}"
  if [ -n "$NAME" ] || [ -n "$ABOUT" ]; then
    u=""
    [ -n "$NAME" ] && u="\"name\":$(json_string "$NAME")"
    [ -n "$ABOUT" ] && u="$u${u:+,}\"about\":$(json_string "$ABOUT")"
    patch="$patch,\"user\":{$u}"
  fi
  patch="$patch}"
  res="$(merge_json merge "$VAULT/.hippocampus.json" "$patch")"
  if echo "$res" | grep -qx unreadable; then
    warn "No pude leer .hippocampus.json de la memoria, así que no lo cambié." "I could not read the memory's .hippocampus.json, so I did not change it."
  else
    kept=""
    for k in $(echo "$res" | sed -n 's/^kept://p'); do
      case "$k" in
        sleep.language) w="$(t "idioma de las notas" "notes language")" ;;
        user.name) w="$(t "nombre" "name")" ;;
        user.about) w="$(t "su trabajo" "your work")" ;;
        *) w="$k" ;;
      esac
      kept="$kept${kept:+, }$w"
    done
    [ -n "$kept" ] && warn "La memoria ya tenía estas opciones y las dejé como estaban: $kept (se cambian en .hippocampus.json)" "The memory already had these choices, so I left them as they were: $kept (change them in .hippocampus.json)"
  fi
  good "Memoria creada en $VAULT" "Memory created in $VAULT"
  fixes="$(echo "$init_out" | grep -c '^FIX ')"
  if [ "$fixes" -gt 0 ]; then warn "La revisión encontró $fixes punto(s) a mirar:" "The check found $fixes thing(s) to look at:"; echo "$init_out"; fi

  # ---- 8. Claude's reply language and the desktop icon ----
  if [ $REPLY_LANG = 1 ]; then
    res="$(merge_json merge "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json" "{\"language\":$(json_string "$(lower "$NOTES")")}")"
    if echo "$res" | grep -qx 'added:language'; then good "Claude responderá en español (ajuste language de Claude Code)" "Claude will answer in $NOTES (Claude Code's language setting)"
    elif echo "$res" | grep -qx 'same:language'; then good "Claude ya respondía en español" "Claude already answered in $NOTES"
    elif echo "$res" | grep -qx unreadable; then warn "No pude leer el archivo de ajustes de Claude Code, así que no lo cambié." "I could not read Claude Code's settings file, so I did not change it."
    else warn "Claude Code ya tenía otro idioma elegido y lo dejé como estaba." "Claude Code already had another language chosen, so I left it."; fi
  fi
  if [ $ICON = 1 ]; then
    make_icon || ICON=0
  fi

  # ---- 9. Obsidian ----
  if [ $WANT_OBSIDIAN = 1 ]; then
    step "Obsidian" "Obsidian"
    install_obsidian || warn "Obsidian no se instaló; puede bajarlo de https://obsidian.md" "Obsidian was not installed; you can get it from https://obsidian.md"
  fi
  OPENED=0
  if [ -n "$(obsidian_app)" ]; then
    if pgrep -x Obsidian >/dev/null 2>&1; then
      warn "Obsidian está abierto, así que no agregué la memoria a su lista." "Obsidian is open, so I did not add the memory to its list."
    else
      res="$(merge_json obsidian "$HOME/Library/Application Support/obsidian/obsidian.json" "{\"path\":$(json_string "$VAULT")}")"
      if echo "$res" | grep -Eqx '(added|same):vault'; then OPENED=1; good "Obsidian abrirá la memoria" "Obsidian will open the memory"; fi
    fi
  fi

  # ---- 10. What is left ----
  step "Listo. Falta esto" "Done. What is left"
  if [ $ICON = 1 ]; then
    say "   1. Haga doble clic en el ícono Claude del escritorio. La primera vez macOS pregunta si Claude puede controlar Terminal: pulse OK." "   1. Double-click the Claude icon on the desktop. The first time, macOS asks whether Claude may control Terminal: click OK."
    say "      Para trabajar en la carpeta de un cliente, arrástrela sobre el ícono." "      To work in a client's folder, drop the folder on the icon."
  else
    say "   1. Cierre Terminal, ábralo de nuevo, escriba claude y pulse Enter." "   1. Quit Terminal, open it again, type claude and press Enter."
  fi
  say "   2. La primera vez pide iniciar sesión con su cuenta de Claude, y si confía en la carpeta: responda que sí." "   2. The first time it asks you to sign in with your Claude account, and whether you trust the folder: say yes."
  [ -n "$NAME" ] && say "   3. Salude a Claude: ya sabe que tiene que llamarle $NAME." "   3. Say hello: Claude already knows to call you $NAME."
  if [ $OPENED = 1 ]; then say "   4. Abra Obsidian: la memoria ya aparece abierta." "   4. Open Obsidian: the memory is already open in it."
  elif [ -n "$(obsidian_app)" ]; then say "   4. En Obsidian elija Abrir carpeta como bóveda y seleccione $VAULT" "   4. In Obsidian choose Open folder as vault and pick $VAULT"; fi
  echo ""
  say "   Privacidad: las notas quedan en esta computadora. Claude lee lo que haga falta con su cuenta; revise en claude.ai, Configuración, Privacidad, si permite usar sus chats para mejorar los modelos." "   Privacy: the notes stay on this computer. Claude reads what it needs through your account; check in claude.ai, Settings, Privacy, whether your chats may be used to improve the models."
  say "   Aprendizaje: al cerrar cada sesión, Claude la resume con su cuenta y guarda lo aprendido en las notas. Lo que escriba entre <private> y </private> nunca se envía. Para apagarlo, en $VAULT/.hippocampus.json ponga \"sleep\": { \"enabled\": false }, o pídaselo a Claude." "   Learning: when a session ends, Claude summarizes it with your account and keeps what it learned in the notes. Text between <private> and </private> is never sent. To turn it off, set \"sleep\": { \"enabled\": false } in $VAULT/.hippocampus.json, or ask Claude."
  say "   Registro de esta instalación: $LOG" "   Log of this install: $LOG"
  return 0
}

# ---- Helpers ----
t() { if [ "$ES" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
c() { printf '\033[%sm%s\033[0m\n' "$1" "$2"; }
say() { local s; s="$(t "$1" "$2")"; [ -n "$s" ] && printf '%s\n' "$s"; return 0; }
step() { echo ""; c 36 "== $(t "$1" "$2")"; }
good() { c 32 "   $(t "$1" "$2")"; }
warn() { c 33 "   $(t "$1" "$2")"; }
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
# ask "question" "default": the answer, trimmed, is left in A (the default when the answer is empty).
ask() {
  if [ -n "$2" ]; then printf '%s [%s]: ' "$1" "$2"; else printf '%s: ' "$1"; fi
  A=""
  IFS= read -r A <&3 || A=""
  [ -n "${HIPPO_TTY:-}" ] && printf '%s\n' "$A"
  A="$(printf '%s' "$A" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  [ -z "$A" ] && A="$2"
  return 0
}
yesno() {
  local d hint
  if [ "$ES" = 1 ]; then hint="(s/n)"; d="n"; [ "$3" = y ] && d="s"; else hint="(y/n)"; d="n"; [ "$3" = y ] && d="y"; fi
  ask "$(t "$1" "$2") $hint" "$d"
  case "$(lower "$A")" in s|si|sí|y|yes) return 0 ;; *) return 1 ;; esac
}
# A name Hippocampus accepts: up to five words of letters, 40 characters at most. Letters with accents pass here;
# hippo init checks the name again and leaves out one it does not accept.
good_name() {
  [ "${#1}" -le 40 ] || return 1
  [ "$(printf '%s' "$1" | wc -w | tr -d ' ')" -le 5 ] || return 1
  printf '%s' "$1" | grep -q '[0-9<>;:/\\|&$`"(){}!?#%*=+,@~^_]' && return 1
  printf '%s' "$1" | grep -q '\[' && return 1
  printf '%s' "$1" | grep -q ']' && return 1
  return 0
}
good_about() {
  [ "${#1}" -le 120 ] || return 1
  printf '%s' "$1" | grep -Eiq 'https?:|www\.' && return 1
  printf '%s' "$1" | grep -q '[<>{}`$|\\"]' && return 1
  return 0
}
full_path() {
  local p="$1"
  case "$p" in "~") p="$HOME" ;; "~/"*) p="$HOME/${p#\~/}" ;; esac
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  while [ "${#p}" -gt 1 ] && [ "${p%/}" != "$p" ]; do p="${p%/}"; done
  printf '%s' "$p"
}
node_major() {
  local v
  v="$(node -v 2>/dev/null)" || { echo 0; return; }
  v="${v#v}"; v="${v%%.*}"
  case "$v" in ''|*[!0-9]*) echo 0 ;; *) echo "$v" ;; esac
}
# /usr/bin/git is only a stand-in until Apple's command line tools are there: running it would open their window.
git_ready() {
  local g
  g="$(command -v git 2>/dev/null)" || return 1
  [ "$g" = /usr/bin/git ] || return 0
  xcode-select -p >/dev/null 2>&1
}
obsidian_app() {
  local a
  for a in "/Applications/Obsidian.app" "$HOME/Applications/Obsidian.app"; do [ -d "$a" ] && { printf '%s' "$a"; return; }; done
}
profile_file() {
  case "${SHELL:-}" in */bash) echo "~/.bash_profile" ;; *) echo "~/.zshrc" ;; esac
}
# Terminal's shell finds what lives in ~/.local/bin (Node.js and Claude Code) once its profile names the folder.
add_to_profile() {
  local f
  f="$(profile_file)"; f="$HOME/${f#\~/}"
  [ -d "$LOCALBIN" ] || return 0
  if [ -f "$f" ] && grep -q '\.local/bin' "$f"; then return 0; fi
  printf '\n# Added by the Hippocampus installer\nexport PATH="$HOME/.local/bin:$PATH"\n' >>"$f"
  good "Agregué ~/.local/bin a $f" "Added ~/.local/bin to $f"
}
# The latest long-term-support Node.js, the official build for this Mac, checked against its published checksum.
install_node() {
  local arch ver dir tmp file sum
  arch="$(uname -m)"; [ "$arch" = x86_64 ] && arch=x64
  ver="$(curl -fsSL https://nodejs.org/dist/index.json | grep -m1 '"lts":"' | sed -n 's/.*"version":"\(v[0-9.]*\)".*/\1/p')"
  [ -n "$ver" ] || { warn "No pude ver cuál es la última versión de Node.js." "Could not find the latest Node.js version."; return 1; }
  file="node-$ver-darwin-$arch.tar.gz"
  tmp="$(mktemp -d)"
  say "   Bajando $file de nodejs.org" "   Downloading $file from nodejs.org"
  curl -fsSL "https://nodejs.org/dist/$ver/$file" -o "$tmp/$file" || { warn "No se pudo bajar Node.js." "Node.js could not be downloaded."; return 1; }
  sum="$(curl -fsSL "https://nodejs.org/dist/$ver/SHASUMS256.txt" | grep "  $file\$" | cut -d' ' -f1)"
  if [ -z "$sum" ] || [ "$(shasum -a 256 "$tmp/$file" | cut -d' ' -f1)" != "$sum" ]; then
    warn "El archivo de Node.js no coincide con el publicado, así que no lo instalé." "The Node.js file does not match the published one, so I did not install it."
    rm -rf "$tmp"; return 1
  fi
  dir="$HOME/.local/share/hippocampus/node"
  mkdir -p "$(dirname "$dir")"
  rm -rf "$dir.new"; mkdir -p "$dir.new"
  tar -xzf "$tmp/$file" -C "$dir.new" --strip-components 1 || { rm -rf "$tmp" "$dir.new"; return 1; }
  rm -rf "$dir"; mv "$dir.new" "$dir"; rm -rf "$tmp"
  mkdir -p "$LOCALBIN"
  for b in node npm npx; do ln -sf "$dir/bin/$b" "$LOCALBIN/$b"; done
  good "Node.js $ver en $dir" "Node.js $ver in $dir"
}
install_obsidian() {
  local url tmp mnt dest
  if command -v brew >/dev/null 2>&1; then brew install --cask obsidian && return 0; fi
  url="$(curl -fsSL https://api.github.com/repos/obsidianmd/obsidian-releases/releases/latest | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=(JSON.parse(s).assets||[]).find(x=>/^Obsidian-[0-9.]+\.dmg$/.test(x.name));if(a&&/^https:\/\/github\.com\/obsidianmd\/obsidian-releases\/releases\/download\//.test(a.browser_download_url))console.log(a.browser_download_url)}catch{}})')"
  [ -n "$url" ] || return 1
  tmp="$(mktemp -d)"; mnt="$tmp/mnt"; mkdir -p "$mnt"
  say "   Bajando Obsidian" "   Downloading Obsidian"
  curl -fsSL "$url" -o "$tmp/Obsidian.dmg" || { rm -rf "$tmp"; return 1; }
  hdiutil attach "$tmp/Obsidian.dmg" -nobrowse -quiet -mountpoint "$mnt" || { rm -rf "$tmp"; return 1; }
  dest="/Applications"; [ -w "$dest" ] || { dest="$HOME/Applications"; mkdir -p "$dest"; }
  cp -R "$mnt/Obsidian.app" "$dest/"; local ok=$?
  hdiutil detach "$mnt" -quiet >/dev/null 2>&1
  rm -rf "$tmp"
  [ $ok = 0 ] && good "Obsidian en $dest" "Obsidian in $dest"
  return $ok
}
# A small app on the desktop: a double-click opens Claude in Terminal in the work folder, and a folder dropped on
# it opens Claude in that folder. An app already there with this name that this installer did not make is kept.
make_icon() {
  local app="$HOME/Desktop/Claude.app" src claude_bin
  if [ -e "$app" ] && [ ! -e "$app/Contents/Resources/hippocampus-installer" ]; then
    warn "Ya hay un Claude.app en el escritorio que no hizo este instalador, así que lo dejé." "There is already a Claude.app on the desktop that this installer did not make, so I left it."
    return 1
  fi
  mkdir -p "$WORK"
  claude_bin="$(command -v claude)"
  src="$(mktemp -d)/claude.applescript"
  cat >"$src" <<EOF
on run
	openClaude("$(as_string "$WORK")")
end run
on open theItems
	repeat with anItem in theItems
		set p to POSIX path of anItem
		if p does not end with "/" then set p to do shell script "dirname " & quoted form of p
		openClaude(p)
	end repeat
end open
on openClaude(p)
	tell application "Terminal"
		activate
		do script "export PATH=\"\$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:\$PATH\"; cd " & quoted form of p & " && " & quoted form of "$(as_string "$claude_bin")"
	end tell
end openClaude
EOF
  rm -rf "$app"
  if ! osacompile -o "$app" "$src"; then warn "No pude crear el ícono." "Could not create the icon."; return 1; fi
  : >"$app/Contents/Resources/hippocampus-installer"
  rm -rf "$(dirname "$src")"
  good "Ícono Claude creado en el escritorio" "Claude icon created on the desktop"
}
as_string() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
json_string() { printf '%s' "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify(s)))'; }
plugin_field() {
  claude plugin list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const p=[].concat(JSON.parse(s)).find(x=>x&&x.id==="hippocampus@hippocampus");if(p&&p[process.argv[1]])console.log(p[process.argv[1]])}catch{}})' "$1"
}
# Settings files are merged by node, which keeps their layout and every value it does not add. A setting is only
# added when the file does not have it yet, so a choice made earlier stays; a file that already existed is first
# copied to <file>.bak-hippocampus. Mode "obsidian" adds the vault to Obsidian's list of vaults, open on first launch.
merge_json() {
  printf '%s' "$3" | node -e '
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const [mode, file] = process.argv.slice(1);
const patch = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
let cur = {};
if (fs.existsSync(file)) {
  try { cur = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { console.log("unreadable"); process.exit(0); }
  if (!cur || typeof cur !== "object" || Array.isArray(cur)) { console.log("unreadable"); process.exit(0); }
}
const out = [];
if (mode === "obsidian") {
  const vaults = cur.vaults && typeof cur.vaults === "object" ? cur.vaults : (cur.vaults = {});
  const same = (a) => path.resolve(String(a)) === path.resolve(patch.path);
  if (Object.values(vaults).some((v) => v && same(v.path))) out.push("same:vault");
  else {
    for (const v of Object.values(vaults)) if (v && typeof v === "object") delete v.open;
    vaults[crypto.randomBytes(8).toString("hex")] = { path: patch.path, ts: Date.now(), open: true };
    out.push("added:vault");
  }
} else {
  const walk = (dst, src, pre) => {
    for (const [k, v] of Object.entries(src)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        if (!dst[k] || typeof dst[k] !== "object" || Array.isArray(dst[k])) { if (dst[k] !== undefined) { out.push("kept:" + pre + k); continue; } dst[k] = {}; }
        walk(dst[k], v, pre + k + ".");
      } else if (dst[k] === undefined || dst[k] === "") { dst[k] = v; out.push("added:" + pre + k); }
      else out.push((JSON.stringify(dst[k]) === JSON.stringify(v) ? "same:" : "kept:") + pre + k);
    }
  };
  walk(cur, patch, "");
}
if (out.some((x) => x.startsWith("added:"))) {
  if (fs.existsSync(file)) fs.copyFileSync(file, file + ".bak-hippocampus");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cur, null, 2) + "\n");
}
console.log(out.join("\n"));
' "$1" "$2"
}

main "$@"
