#!/usr/bin/env zsh

skip_global_compinit=1
ZDOTDIR=$HOME/.config/zsh
PATH=$HOME/.local/bin/:$PATH
PATH=$HOME/.composer/vendor/bin:$PATH

# Supply-chain cooldown: npm ignores package versions published in the last 7 days
# (npm >= 11.10; uv's equivalent lives in uv/.config/uv/uv.toml)
export npm_config_min_release_age=7

# Pi coding agent: config in ~/.config, session history in ~/.local/state
export PI_CODING_AGENT_DIR="$HOME/.config/pi"
export PI_CODING_AGENT_SESSION_DIR="$HOME/.local/state/pi/sessions"

export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"                                                                 # This loads nvm
[ -s "/opt/homebrew/opt/nvm/nvm.sh" ] && \. "/opt/homebrew/opt/nvm/nvm.sh"                                       # This loads nvm
[ -s "/opt/homebrew/opt/nvm/etc/bash_completion.d/nvm" ] && \. "/opt/homebrew/opt/nvm/etc/bash_completion.d/nvm" # This loads nvm bash_completion
nvm use node --silent

# Vite+ bin (https://viteplus.dev)
[ -s "$HOME/.vite-plus/env" ] && . "$HOME/.vite-plus/env"
[ -s "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

export PATH="$HOME/.config/composer/vendor/bin/:$PATH"
