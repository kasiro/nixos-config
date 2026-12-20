#!/usr/bin/env bash
if [ "$(niripip hidden | wc -l)" -gt 0 ]; then
    niripip restore-all-hidden
fi
