#!/usr/bin/env bash
# Source from a root-owned maintenance entrypoint. Keep the descriptor open for the whole operation.
readonly CPREN131_ROOT=/var/lib/cap-prenatal-deployments
readonly CPREN131_LOCK="$CPREN131_ROOT/lock"
readonly CPREN131_PENDING="$CPREN131_ROOT/maintenance.pending"
readonly CPREN131_PROMOTION_STATE="$CPREN131_ROOT/promotion-state.json"

cpren131_lock_identity() {
    /usr/bin/stat -Lc '%d:%i:%u:%g:%a:%h:%f' -- "$1"
}

cpren131_acquire() {
    if [[ $EUID -ne 0 || -v CPREN131_FD || ! -d $CPREN131_ROOT || -L $CPREN131_ROOT ||
          $(/usr/bin/realpath -e -- "$CPREN131_ROOT") != "$CPREN131_ROOT" ||
          $(/usr/bin/stat -c '%u:%g:%a' -- "$CPREN131_ROOT") != 0:0:700 ||
          ! -f $CPREN131_LOCK || -L $CPREN131_LOCK ||
          $(/usr/bin/stat -c '%u:%g:%a:%h' -- "$CPREN131_LOCK") != 0:0:600:1 ]]; then
        printf '%s\n' 'CPREN-131: invalid lock custody or nested acquisition' >&2
        return 2
    fi
    local path_id fd_id
    path_id=$(cpren131_lock_identity "$CPREN131_LOCK") || return 2
    if ! exec {CPREN131_FD}<"$CPREN131_LOCK"; then return 2; fi
    fd_id=$(cpren131_lock_identity "/proc/$$/fd/$CPREN131_FD") || return 2
    if [[ $fd_id != "$path_id" ]]; then return 2; fi
    /usr/bin/flock -n -E 75 "$CPREN131_FD" || return "$?"
    if [[ $(cpren131_lock_identity "$CPREN131_LOCK") != "$fd_id" ]]; then return 2; fi
    readonly CPREN131_LOCK_ID="$fd_id"
}

cpren131_require_promotion_clear() {
    if [[ ! -v CPREN131_LOCK_ID ]]; then return 2; fi
    if [[ ! -e $CPREN131_PROMOTION_STATE && ! -L $CPREN131_PROMOTION_STATE ]]; then return 0; fi
    /usr/bin/python3 -I - "$CPREN131_PROMOTION_STATE" <<'PY'
import json
import re
import stat
import sys
from pathlib import Path

path = Path(sys.argv[1])
try:
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077
            or info.st_nlink != 1):
        raise ValueError()
    state = json.loads(path.read_text())
    if (not isinstance(state, dict) or not re.fullmatch(r"[0-9a-f]{40}", state.get("active", ""))
            or "pending" not in state or state["pending"] is not None):
        raise ValueError()
except (OSError, ValueError, TypeError):
    sys.exit("CPREN-131: reconcile the promotion journal")
PY
}

cpren131_require_clear() {
    if [[ ! -v CPREN131_LOCK_ID || -e $CPREN131_PENDING || -L $CPREN131_PENDING ]]; then
        printf '%s\n' 'CPREN-131: acquire the lock or reconcile pending maintenance' >&2
        return 2
    fi
    cpren131_require_promotion_clear
}

cpren131_begin() {
    cpren131_require_clear || return "$?"
    case ${1-} in
        node-runtime|cap-perimeter|cpren130-frontend|cpren130-full) ;;
        *) return 2 ;;
    esac
    ( umask 077; set -o noclobber; printf '%s %s pid=%s\n' "$1" "$(/usr/bin/date -u +%FT%TZ)" "$$" >"$CPREN131_PENDING" ) || return 2
    /usr/bin/sync -f "$CPREN131_ROOT"
}

cpren131_finish() {
    # Caller has already proven the intended or restored state while holding the lock.
    if [[ ! -v CPREN131_LOCK_ID || ! -f $CPREN131_PENDING || -L $CPREN131_PENDING ]]; then return 2; fi
    /usr/bin/rm -- "$CPREN131_PENDING"
    /usr/bin/sync -f "$CPREN131_ROOT"
}
