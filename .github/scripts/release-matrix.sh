#!/usr/bin/env bash
# Turns release-please's outputs into the release workflow's matrices: one
# entry per release made in this run, with what building and attaching it
# needs.
#
# Checks every package in the config first, released or not: each needs a
# `component` that is the id of a plugin build target or of a non-plugin
# release (plugin-ci.json `releases`). The workflow also runs it before
# release-please (with no releases), so a config mistake fails before a tag
# and a release exist that no later run would build.
#
# release-please reports each release under its package path
# (`<path>--tag_name`, `<path>--sha`, `<path>--version`). The root path `.` is
# the exception: its outputs have no prefix (`tag_name`, `sha`, `version`).
# The package's `component` in the release-please config is the id, which
# matches that entry in discover-plugins' targets or artifacts.
#
# Each plugin that compiles shared code has a release-please config of its
# own (RELEASES.md, "One config for each plugin"), so CONFIG can name several
# files, separated by spaces. RELEASE_OUTPUTS is then a JSON array with the
# outputs of each release-please run, in the same order. With one config it
# can be that run's outputs object.
#
# Env: RELEASE_OUTPUTS (release-please-action's outputs, as JSON), CONFIG
# (release-please config files), TARGETS (discover-plugins' targets), ARTIFACTS
# (discover-plugins' artifacts; optional), GITHUB_OUTPUT. It gets three JSON
# arrays of {id, kind, tag, sha, version, dir, pkg, script, dist,
# package_json, files, notes}:
#   releases   every release, for the attach job
#   plugins    those with kind "plugin": built, signed and zipped
#   artifacts  those with kind "artifact": built and checked by `script`
# `files` is what the attach job uploads from the build's artifact, one glob
# per line. The upload fails for a glob that matches no file, so only a panel of
# grafana-echarts has the glob of a panel spec. The build job writes a spec only
# for that glob. `notes` is the file it appends to the release notes, or empty.
# `dist` and `package_json` are empty for a plugin.
set -euo pipefail
# shellcheck source=SCRIPTDIR/annotations.sh
source "$(dirname "$0")/annotations.sh"

ARTIFACTS="${ARTIFACTS:-[]}"
if [ -z "$ARTIFACTS" ]; then
	ARTIFACTS='[]'
fi

# Prints the plugin target or the non-plugin release with this id, with its
# kind, or nothing.
find_entry() {
	jq -c --arg id "$1" --argjson artifacts "$ARTIFACTS" '
		(map(select(.id == $id) | {kind: "plugin", id, dir, pkg, script, dist: "", package_json: ""} + (if has("args") then {args} else {} end))
		+ ($artifacts | map(select(.id == $id) | {kind: "artifact", id, dir, pkg, script, dist, package_json: (.package_json // "")} + (if has("args") then {args} else {} end))))
		| first // empty' <<<"$TARGETS"
}

for file in $CONFIG; do
	for path in $(jq -r '.packages | keys[]' "$file"); do
		id="$(jq -r --arg path "$path" '.packages[$path].component // ""' "$file")"
		if [ -z "$id" ]; then
			echo "::error file=$(escape_property "$file")::$(escape_message "release-please package '$path' has no component (plugin id)")"
			exit 1
		fi
		if [ -z "$(find_entry "$id")" ]; then
			echo "::error file=$(escape_property "$file")::$(escape_message "release-please component '$id' matches no plugin that a package builds, and no plugin-ci.json release")"
			exit 1
		fi
	done
done

# The configs and the outputs are joined by position, so a missing entry
# would give a config the outputs of another run.
count="$(wc -w <<<"$CONFIG")"
if ! jq -e --argjson count "$count" 'type != "array" or length == $count' <<<"$RELEASE_OUTPUTS" >/dev/null; then
	echo "::error::$(escape_message "RELEASE_OUTPUTS has $(jq length <<<"$RELEASE_OUTPUTS") entries, but CONFIG names $((count)) configs")"
	exit 1
fi

releases='[]'
index=0
for file in $CONFIG; do
	# The outputs of this config's run; none before release-please has run.
	outputs="$(jq -c --argjson index "$index" 'if type == "array" then .[$index] // {} else . end' <<<"$RELEASE_OUTPUTS")"
	index=$((index + 1))
	paths_released="$(jq -c '.paths_released // "[]" | fromjson' <<<"$outputs")"
	for path in $(jq -r '.[]' <<<"$paths_released"); do
		if ! jq -e --arg path "$path" '.packages | has($path)' "$file" >/dev/null; then
			echo "::error file=$(escape_property "$file")::$(escape_message "release-please reported unregistered package '$path'; refusing to build or publish it")"
			exit 1
		fi
		id="$(jq -r --arg path "$path" '.packages[$path].component' "$file")"
		entry="$(find_entry "$id")"
		# release-please-action's setPathOutput: no prefix for the root path.
		prefix="$path--"
		if [ "$path" = . ]; then
			prefix=''
		fi
		release="$(jq -c --arg prefix "$prefix" '{
			tag: .["\($prefix)tag_name"],
			sha: .["\($prefix)sha"],
			version: .["\($prefix)version"]
		}' <<<"$outputs")"
		# A release with no tag or commit would build the default branch and attach to nothing.
		if ! jq -e 'all(.[]; type == "string" and length > 0)' <<<"$release" >/dev/null; then
			echo "::error file=$(escape_property "$file")::$(escape_message "release-please released '$path' but its outputs have no tag_name, sha or version")"
			exit 1
		fi
		# Two configs can have the same package path, so a wrong order of CONFIG
		# or RELEASE_OUTPUTS would build one plugin for the tag of the other.
		tag="$(jq -r '.tag' <<<"$release")"
		if [[ "$tag" != "$id/v"* ]]; then
			echo "::error file=$(escape_property "$file")::$(escape_message "release-please released '$tag', which is not a tag of component '$id': CONFIG and RELEASE_OUTPUTS must have the same order")"
			exit 1
		fi
		releases="$(jq -c --argjson release "$release" --argjson entry "$entry" '
			. + [$entry + $release + (
				if $entry.kind == "plugin"
				then {files: ("release-assets/*.zip\nrelease-assets/*.zip.sha1"
					+ (if $entry.pkg == "@plugins/grafana-echarts" and $entry.id != "grafana-echarts-app" then "\nrelease-assets/*.spec.json" else "" end)), notes: ""}
				else {files: "release-assets/files/*", notes: "release-assets/notes/release-notes.md"}
				end)]' <<<"$releases")"
	done
done

echo "Releases to build: $releases"
{
	echo "releases=$releases"
	echo "plugins=$(jq -c 'map(select(.kind == "plugin"))' <<<"$releases")"
	echo "artifacts=$(jq -c 'map(select(.kind == "artifact"))' <<<"$releases")"
} >>"$GITHUB_OUTPUT"
