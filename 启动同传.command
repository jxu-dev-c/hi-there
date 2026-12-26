#!/bin/zsh
cd "${0:A:h}"
if [[ -f .local/Hi-There-access.html ]]; then
  open .local/Hi-There-access.html
else
  open https://hi-there-ashy.vercel.app
fi
