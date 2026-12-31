source $HOME/.config/zsh/aliases.zsh

export EDITOR=nvim
export VISUAL=nvim

if [[ "$OSTYPE" == "linux-gnu"* ]]; then
  KEY_UP='\eOA'
  KEY_DOWN='\eOB'
elif [[ "$OSTYPE" == "darwin"* ]]; then
  KEY_UP='^[[A'
  KEY_DOWN='^[[B'
  export SSH_AUTH_SOCK="$HOME/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"
  export PATH="/opt/homebrew/bin:$PATH"
  export PATH="$HOME/.local/bin:$PATH"
else
fi

# Emacs keys (Ctrl-A, Ctrl-E, ...). Without this zsh switches to vi mode whenever
# it inherits EDITOR=nvim, e.g. in a nested shell.
bindkey -e
bindkey '^[[3~' delete-char  # forward delete

eval "$(starship init zsh)"
export STARSHIP_CONFIG=~/.config/starship/starship.toml
export STARSHIP_CACHE=~/.cache/starship

# Created by Zap installer
[ -f "${XDG_DATA_HOME:-$HOME/.local/share}/zap/zap.zsh" ] && source "${XDG_DATA_HOME:-$HOME/.local/share}/zap/zap.zsh"
plug "zsh-users/zsh-autosuggestions"
plug "zsh-users/zsh-syntax-highlighting"

plug "zsh-users/zsh-history-substring-search"
bindkey $KEY_UP history-substring-search-up
bindkey $KEY_DOWN history-substring-search-down
HISTORY_SUBSTRING_SEARCH_HIGHLIGHT_FOUND='fg=green,underline'
HISTORY_SUBSTRING_SEARCH_HIGHLIGHT_NOT_FOUND='fg=red,underline'
[ -f "${XDG_DATA_HOME:-$HOME/.cache}/zsh/history" ] && mkdir -p $HOME/.cache/zsh
export HISTFILE="$HOME/.cache/zsh/history"

autoload -U edit-command-line
zle -N edit-command-line
bindkey '^xe' edit-command-line
bindkey '^x^e' edit-command-line

bindkey '^[[1;3D' backward-word
bindkey '^[[1;3C' forward-word

# HISTORY https://unix.stackexchange.com/questions/273861/unlimited-history-in-zsh/273863#273863
HISTSIZE=10000000
SAVEHIST=10000000
setopt BANG_HIST              # Treat the '!' character specially during expansion.
setopt EXTENDED_HISTORY       # Write the history file in the ":start:elapsed;command" format.
setopt INC_APPEND_HISTORY     # Write to the history file immediately, not when the shell exits.
setopt SHARE_HISTORY          # Share history between all sessions.
setopt HIST_EXPIRE_DUPS_FIRST # Expire duplicate entries first when trimming history.
setopt HIST_IGNORE_DUPS       # Don't record an entry that was just recorded again.
setopt HIST_IGNORE_ALL_DUPS   # Delete old recorded entry if new entry is a duplicate.
setopt HIST_FIND_NO_DUPS      # Do not display a line previously found.
setopt HIST_IGNORE_SPACE      # Don't record an entry starting with a space.
setopt HIST_SAVE_NO_DUPS      # Don't write duplicate entries in the history file.
setopt HIST_REDUCE_BLANKS     # Remove superfluous blanks before recording entry.
setopt HIST_VERIFY            # Don't execute immediately upon history expansion.
setopt HIST_BEEP              # Beep when accessing nonexistent history.

# If you want a special location for the compdump, and only one location, you need to skip_global_compinit in your .zshenv
# https://superuser.com/questions/1785213/change-the-default-location-of-zsh-completion-cache-files-for-macos/1824845#1824845
autoload -Uz compinit && compinit -d $HOME/.cache/zsh/compdump
zstyle ':completion:*' cache-path "$HOME/.cache/zsh/zcompcache"
# case insensitive path-completion
zstyle ':completion:*' matcher-list 'm:{[:lower:][:upper:]}={[:upper:][:lower:]}' 'm:{[:lower:][:upper:]}={[:upper:][:lower:]} l:|=* r:|=*' 'm:{[:lower:][:upper:]}={[:upper:][:lower:]} l:|=* r:|=*' 'm:{[:lower:][:upper:]}={[:upper:][:lower:]} l:|=* r:|=*'
# partial completion suggestions
# zstyle ':completion:*' list-suffixes zstyle ':completion:*' expand prefix suffix
eval "$(zoxide init zsh)"

# fzf shell integration: Ctrl-R history, Ctrl-T files, Alt-C cd
if command -v fzf >/dev/null; then
  if fzf --zsh >/dev/null 2>&1; then
    source <(fzf --zsh)
  else
    # fzf < 0.48 (e.g. Ubuntu's apt package) ships these as separate files
    [ -f /usr/share/doc/fzf/examples/key-bindings.zsh ] && source /usr/share/doc/fzf/examples/key-bindings.zsh
    [ -f /usr/share/doc/fzf/examples/completion.zsh ] && source /usr/share/doc/fzf/examples/completion.zsh
  fi
fi

# Tab: normal completion. Tab twice: fzf, no ** needed
# Don't use $LASTWIDGET here: zsh-autosuggestions overwrites it asynchronously.
_tab_or_fzf() {
  if [[ "$HISTNO:$CURSOR:$BUFFER" == "$_tab_state" ]]; then
    local FZF_COMPLETION_TRIGGER=''
  fi
  zle fzf-completion
  typeset -g _tab_state="$HISTNO:$CURSOR:$BUFFER"
}
zle -N _tab_or_fzf
bindkey '^I' _tab_or_fzf
