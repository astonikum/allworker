FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends git gh curl python3 python3-pip python3-venv build-essential cmake jq ripgrep unzip xvfb xauth xdotool scrot chromium fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g @openai/codex @anthropic-ai/claude-code && mkdir /work && chown node:node /work
USER node
WORKDIR /work
ENV DISPLAY=:99
CMD ["Xvfb",":99","-screen","0","1440x900x24","-nolisten","tcp"]
