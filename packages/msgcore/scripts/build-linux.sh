#!/bin/sh
# Build and test the Linux binary inside a container, so that it runs on older systems
# than the build machine. Run from the directory that holds the three checkouts:
#   TargetcoreNode/packages/msgcore/scripts/build-linux.sh glibc|musl
set -eu
libc=$1
work=$(pwd)
steps='cd /work/TargetcoreNode && npm ci && npm run build && npm test && npm run prebuild-binary -w @ivyware/msgcore'
case $libc in
  glibc)
    # glibc 2.28 is the oldest that the official Node.js builds support.
    node_dir=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")
    docker run --rm -v "$work:/work" -v "$node_dir:/opt/node:ro" \
      "quay.io/pypa/manylinux_2_28_$(uname -m)" \
      bash -ec "export PATH=\$PATH:/opt/node/bin; cmake --version; g++ --version; $steps" ;;
  musl)
    docker run --rm -v "$work:/work" node:24-alpine \
      sh -ec "apk add --no-cache bash build-base cmake linux-headers; $steps" ;;
  *) echo "Use glibc or musl" >&2; exit 2 ;;
esac
