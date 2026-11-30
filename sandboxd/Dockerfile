# The sandbox image: what Pilot finds on its own Linux computer.
FROM node:24-bookworm-slim AS node

FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates curl wget git jq less nano file procps \
      zip unzip xz-utils sqlite3 ripgrep csvkit poppler-utils imagemagick \
      python3 python3-pip python3-venv python3-pandas python3-openpyxl \
      python3-requests python3-bs4 python3-lxml \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && userdel -r ubuntu 2>/dev/null; useradd -u 1000 -d /workspace -s /bin/bash sandbox

# The root filesystem is read-only: installs go to the workspace volume.
ENV HOME=/workspace \
    PIP_USER=1 PIP_BREAK_SYSTEM_PACKAGES=1 \
    NPM_CONFIG_PREFIX=/workspace/.npm-global \
    PATH=/workspace/.local/bin:/workspace/.npm-global/bin:/usr/local/bin:/usr/bin:/bin
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]
