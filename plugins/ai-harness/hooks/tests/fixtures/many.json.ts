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
          "id": "check-in:goal",
          "kind": "check-in",
          "mechanism": "goal-waker",
          "label": "goal check-in",
          "command": "prompt",
          "state": "armed",
          "blocked_on": null,
          "reason": null,
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": null,
          "fires_at": "2026-10-25T14:34:00Z",
          "detail": {}
        },
        {
          "id": "reload:beads-ui",
          "kind": "reload",
          "mechanism": "session-reload",
          "label": "reload beads-ui",
          "command": "/reload-plugins",
          "state": "waiting",
          "blocked_on": "busy",
          "reason": "status-busy",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": "2026-10-25T14:32:00Z",
          "fires_at": null,
          "detail": {}
        },
        {
          "id": "injection:idle-nudge",
          "kind": "injection",
          "mechanism": "idle-nudge",
          "label": "idle nudge",
          "command": "prompt",
          "state": "held",
          "blocked_on": "boundary",
          "reason": "boundary-held",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": null,
          "fires_at": null,
          "detail": {}
        },
        {
          "id": "reload:ai-harness",
          "kind": "reload",
          "mechanism": "session-reload",
          "label": "reload ai-harness",
          "command": "/reload-plugins",
          "state": "waiting",
          "blocked_on": "draft",
          "reason": "waiting-draft",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": "2026-10-25T14:32:00Z",
          "fires_at": null,
          "detail": {}
        },
        {
          "id": "injection:compact",
          "kind": "injection",
          "mechanism": "compact",
          "label": "compact",
          "command": "prompt",
          "state": "waiting",
          "blocked_on": "draft",
          "reason": "composer-nonempty",
          "since": "2026-10-25T14:24:10Z",
          "next_check_at": "2026-10-25T14:30:40Z",
          "fires_at": null,
          "detail": {}
        }
      ]
    }
  }
};
