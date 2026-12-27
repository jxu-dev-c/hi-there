#!/bin/zsh
cd "${0:A:h}"
if [[ -s .local/site ]]; then
  open "$(head -n 1 .local/site)"
else
  echo "请先运行 npm run deploy 部署自己的实例。"
fi
