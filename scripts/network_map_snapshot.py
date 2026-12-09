#!/usr/bin/env python3
"""Export nearby Wi-Fi names and known local neighbors as Network Map JSON.

Requires Linux and NetworkManager (nmcli); --include-neighbors also uses iproute2
(ip). This asks the local Wi-Fi adapter to refresh its list of broadcast access
points. Only when explicitly passed --include-neighbors does it read the existing
kernel neighbor table for the currently connected Wi-Fi. It does not probe IPs,
ports, or devices, and it never tries to connect to another network.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import subprocess
import sys
from typing import Any, Sequence


class CollectorError(RuntimeError):
    pass


def run_command(args: Sequence[str], *, timeout: int = 35, required: bool = True) -> str:
    try:
        result = subprocess.run(
            list(args),
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError as error:
        if required:
            raise CollectorError(f"Required command not found: {args[0]}") from error
        return ""
    except subprocess.TimeoutExpired as error:
        if required:
            raise CollectorError(f"Timed out running {args[0]}.") from error
        return ""

    if result.returncode != 0 and required:
        detail = result.stderr.strip()
        raise CollectorError(f"{args[0]} failed" + (f": {detail}" if detail else "."))
    return result.stdout.strip()


def split_nmcli_fields(line: str) -> list[str]:
    """Split nmcli terse output on unescaped colons and unescape field text."""
    fields: list[str] = []
    field: list[str] = []
    escaped = False
    for character in line:
        if escaped:
            field.append(character)
            escaped = False
        elif character == "\\":
            escaped = True
        elif character == ":":
            fields.append("".join(field))
            field = []
        else:
            field.append(character)
    if escaped:
        field.append("\\")
    fields.append("".join(field))
    return fields


def parse_wifi_rows(output: str) -> list[dict[str, Any]]:
    """Normalize and combine access points that advertise the same SSID/security."""
    networks: dict[tuple[str, str], dict[str, Any]] = {}
    for line in output.splitlines():
        if not line.strip():
            continue
        fields = split_nmcli_fields(line)
        if len(fields) < 4:
            continue
        in_use, raw_ssid, raw_security, raw_signal = fields[:4]
        ssid = raw_ssid.strip() or "(Hidden SSID)"
        security = raw_security.strip()
        if not security or security == "--":
            security = "Open"
        try:
            signal = max(0, min(100, int(raw_signal.strip())))
        except ValueError:
            signal = None

        key = (ssid, security)
        connected = in_use.strip() == "*"
        existing = networks.get(key)
        if existing is None:
            networks[key] = {
                "ssid": ssid,
                "security": security,
                "routerName": "Nearby Wi-Fi access point",
                "devices": [],
                "connected": connected,
                **({"signalPercent": signal} if signal is not None else {}),
            }
            continue

        existing["connected"] = existing["connected"] or connected
        previous_signal = existing.get("signalPercent")
        if signal is not None and (previous_signal is None or signal > previous_signal):
            existing["signalPercent"] = signal

    return list(networks.values())


def connected_wifi_interface(output: str) -> str | None:
    for line in output.splitlines():
        fields = split_nmcli_fields(line)
        if len(fields) < 3:
            continue
        device, kind, state = fields[:3]
        normalized_state = state.strip().lower()
        connected = normalized_state == "connected" or normalized_state.startswith("connected") or normalized_state.endswith("(connected)")
        if kind.strip().lower() == "wifi" and connected:
            return device.strip() or None
    return None


def default_gateway(interface: str) -> str | None:
    output = run_command(
        ["ip", "-j", "route", "show", "default", "dev", interface],
        required=True,
    )
    try:
        routes = json.loads(output or "[]")
    except json.JSONDecodeError:
        return None
    for route in routes:
        gateway = route.get("gateway") if isinstance(route, dict) else None
        if isinstance(gateway, str) and gateway:
            return gateway
    return None


def known_neighbor_devices(interface: str, gateway: str | None) -> list[dict[str, str]]:
    """Read only existing neighbor-cache entries; do not send discovery probes."""
    output = run_command(["ip", "-j", "neigh", "show", "dev", interface], required=True)
    try:
        entries = json.loads(output or "[]")
    except json.JSONDecodeError:
        return []

    devices: list[dict[str, str]] = []
    seen: set[str] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        address = entry.get("dst")
        state_value = entry.get("state", [])
        states = state_value if isinstance(state_value, list) else [state_value]
        states = {str(state).upper() for state in states}
        if not isinstance(address, str) or not address or address == gateway:
            continue
        if states.intersection({"FAILED", "INCOMPLETE"}) or address in seen:
            continue
        seen.add(address)
        devices.append({
            "name": f"Known neighbor {address}",
            "kind": "other",
            "ipAddress": address,
            "status": "unknown",
        })
    return devices


def collect_snapshot(*, rescan: bool = True, include_neighbors: bool = False) -> dict[str, Any]:
    rescan_option = "yes" if rescan else "no"
    wifi_output = run_command([
        "nmcli", "--terse", "--escape", "yes",
        "--fields", "IN-USE,SSID,SECURITY,SIGNAL",
        "device", "wifi", "list", "--rescan", rescan_option,
    ])
    networks = parse_wifi_rows(wifi_output)
    if not networks:
        raise CollectorError("No Wi-Fi access points were reported. Check that this PC has a Wi-Fi adapter and NetworkManager is running.")

    if include_neighbors:
        connected_interface = connected_wifi_interface(run_command([
            "nmcli", "--terse", "--escape", "yes",
            "--fields", "DEVICE,TYPE,STATE", "device", "status",
        ]))
        if connected_interface:
            active = next((network for network in networks if network["connected"]), None)
            if active:
                active["routerName"] = "Connected Wi-Fi access point"
                gateway = default_gateway(connected_interface)
                if gateway:
                    active["routerIp"] = gateway
                active["devices"] = known_neighbor_devices(connected_interface, gateway)

    timestamp = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return {"version": 1, "capturedAt": timestamp, "networks": networks}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", "-o",
        help="write the JSON snapshot to this file (default: standard output)",
    )
    parser.add_argument(
        "--cached-only",
        action="store_true",
        help="use NetworkManager's cached access-point list without asking for a fresh scan",
    )
    parser.add_argument(
        "--include-neighbors",
        action="store_true",
        help="also include IPs already in the current Wi-Fi neighbor cache (only use on a network you administer)",
    )
    args = parser.parse_args(argv)

    try:
        snapshot = collect_snapshot(
            rescan=not args.cached_only,
            include_neighbors=args.include_neighbors,
        )
        rendered = json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n"
        if args.output:
            with open(args.output, "w", encoding="utf-8") as output_file:
                output_file.write(rendered)
            print(f"Wrote {len(snapshot['networks'])} Wi-Fi entries to {args.output}", file=sys.stderr)
        else:
            sys.stdout.write(rendered)
    except (CollectorError, OSError) as error:
        print(f"Network map snapshot failed: {error}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("Network map snapshot cancelled.", file=sys.stderr)
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
