#!/usr/bin/env bash
# Run "prepare" at the repo root, then "pack" in plugins/ after workspace setup.
set -euo pipefail

# Only enable a package once its build and trusted publisher are ready.
case "$PACKAGE" in
  @grafana/viz-ui)
    component=grafana-viz-ui
    workspace=$PACKAGE
    directory=packages/@grafana/viz-ui
    ;;
  @grafana/table)
    component=grafana-table
    workspace=$PACKAGE
    directory=packages/@grafana/table
    ;;
  @grafana/viz-renderer)
    component=grafana-echarts-renderer
    workspace=@plugins/grafana-echarts
    directory=packages/@plugins/grafana-echarts/dist-renderer-npm
    version_file=plugins/packages/@plugins/grafana-echarts/src/renderer/version.txt
    ;;
  *) echo "::error::Unsupported npm package"; exit 1 ;;
esac

case "$1" in
  prepare)
    # HEAD is main at dispatch. Never build an arbitrary ref or substitute a
    # newer main commit when retrying a tagged release.
    manifest="plugins/$directory/package.json"
    if [[ -n $TAG ]]; then
      if [[ ! $TAG =~ ^${component}/v([0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
        echo "::error::Expected a $component/vX.Y.Z tag"
        exit 1
      fi
      version=${BASH_REMATCH[1]}
      sha=$(git rev-parse --verify "refs/tags/$TAG^{commit}")
      if ! git merge-base --is-ancestor "$sha" HEAD; then
        echo "::error::The release is not on main"
        exit 1
      fi
      git switch --detach "$sha"
    elif [[ $PACKAGE != @grafana/table && ${DRY_RUN:-false} != true ]]; then
      echo "::error::Publish $PACKAGE from its release tag"
      exit 1
    fi

    if [[ $PACKAGE == @grafana/viz-renderer ]]; then
      source_version=$(cat "$version_file")
    else
      source_version=$(jq -er --arg name "$PACKAGE" 'select(.name == $name) | .version' "$manifest")
    fi
    if [[ ! $source_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || $source_version != "${version:-$source_version}" ]]; then
      echo "::error::Expected a stable package version matching the release"
      exit 1
    fi
    printf 'workspace=%s\nversion=%s\n' "$workspace" "$source_version" >> "$GITHUB_OUTPUT"
    ;;
  pack)
    # Use build:npm because Turbo runs a dependency's build before each plugin
    # build. Plugins read src/ directly and do not need the dist/ files.
    pnpm --filter "$workspace" run test:ci
    pnpm --filter "$workspace" run type-check
    if [[ $PACKAGE == @grafana/viz-renderer ]]; then
      pnpm --filter "$workspace" run build:renderer-npm
    else
      pnpm --filter "$workspace" run build:npm
    fi

    # pnpm applies publishConfig so the packed entry points refer to dist/.
    out="$RUNNER_TEMP/npm-pack"
    mkdir "$out"
    (cd "$directory" && pnpm pack --pack-destination "$out")
    archives=("$out"/*.tgz)
    if [[ ${#archives[@]} != 1 || ! -f ${archives[0]} ]]; then
      echo "::error::Expected exactly one package tarball"
      exit 1
    fi
    archive=${archives[0]}
    tar -xOzf "$archive" package/package.json | jq -e --arg name "$PACKAGE" --arg version "$EXPECTED_VERSION" '
      .name == $name and .version == $version and .private != true and
      (.repository.url | sub("^git\\+"; "") == "https://github.com/grafana/dataviz.git")
    '
    files=$(tar -tzf "$archive" | grep -v '/$')
    if [[ $PACKAGE == @grafana/viz-renderer ]]; then
      # The build stages a complete package, including chunks with generated names.
      staged=$(cd "$directory" && find . -type f | sed 's|^\./|package/|' | sort)
      diff -u <(printf '%s\n' "$staged") <(sort <<<"$files")

      # A missing export target could be absent from both the directory and the archive.
      required=$(jq -er '.exports | .. | strings | ltrimstr("./")' "$directory/package.json")
    else
      # pnpm pack succeeds even if dist/ is missing.
      required=$(printf '%s\n' dist/index.js dist/index.d.ts)
    fi
    while IFS= read -r file; do
      grep -qxF "package/$file" <<<"$files" || { echo "::error::Missing $file"; exit 1; }
    done <<<"$required"
    ;;
  *) exit 1 ;;
esac
