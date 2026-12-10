export default {
  "schema": "aih-indicators/v1",
  "written_at": "2026-10-25T14:30:00Z",
  "next_tick_at": "2026-10-25T14:32:00Z",
  "host_profile": "host-alpha",
  "display": {
    "band": true,
    "toasts": {
      "injection": true,
      "reload": true,
      "message": true
    },
    "pane_hotkey": "a",
    "stale_after_seconds": 300
  },
  "sources": {
    "session-reload": {
      "ok": true
    },
    "attempts": {
      "ok": true,
      "scanned": 41,
      "unmapped": 2
    },
    "goal-waker": {
      "ok": true
    },
    "sessions": {
      "ok": true,
      "live": 2
    }
  },
  "targets": {
    "beads-ui": {
      "installed": "0.17.0 419193c",
      "last_refresh_at": "2026-10-25T14:28:00Z",
      "last_refresh_result": "up-to-date"
    }
  },
  "sessions": {
    "4b1f6c2e-0d1a-4c55-9a77-3e2f1a0b9c11": {
      "name": "worker-a1",
      "entries": [
        {
          "id": "reload:beads-ui",
          "kind": "reload",
          "mechanism": "session-reload",
          "label": "reload beads-ui",
          "command": "/reload-plugins",
          "state": "waiting",
          "blocked_on": "draft",
          "reason": "composer-nonempty",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": "2026-10-25T14:31:30Z",
          "fires_at": null,
          "detail": {
            "loaded": "0.16.0",
            "wanted": "0.17.0 419193c"
          }
        }
      ]
    },
    "8c2d7e3f-1e2b-4d66-8b88-4f3a2b1c0d22": {
      "name": "helper-1",
      "entries": [
        {
          "id": "injection:idle-nudge",
          "kind": "injection",
          "mechanism": "idle-nudge",
          "label": "goal check-in nudge",
          "command": "prompt",
          "state": "held",
          "blocked_on": "boundary",
          "reason": "boundary-held",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": null,
          "fires_at": null,
          "detail": {
            "attempt_id": "att-7f3a"
          }
        }
      ]
    }
  }
};
