#!/bin/sh
# Update the live site on Silk: pull the repo and copy site/ to the web root (keeps flipbooks/ there).
set -e
cd ~/work/instruments/2026-12allotaxonometry && git pull && rsync -a site/ ~/www/allotaxonometry/
