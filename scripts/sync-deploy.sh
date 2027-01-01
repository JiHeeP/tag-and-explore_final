#!/usr/bin/env bash
# source-restored를 빌드해 recovered-deploy/assets에 복사하고,
# 운영 HTML(index.html, recovered-deploy/index.html, view/*/index.html)의 번들 파일명을 바꾼다.
set -euo pipefail
cd "$(dirname "$0")/.."

(cd source-restored && npm run build -- --base=/recovered-deploy/)

# 시작 파일은 빌드된 HTML에서 읽는다. 나머지는 필요할 때 받는 파일이라 함께 복사만 한다.
# 이전 파일은 지우지 않는다: 이미 열려 있는 탭이 예전 파일을 나중에 받을 수 있다.
js=$(grep -oE 'index-[A-Za-z0-9_-]+\.js' source-restored/dist/index.html | head -1)
css=$(grep -oE 'index-[A-Za-z0-9_-]+\.css' source-restored/dist/index.html | head -1)
cp source-restored/dist/assets/* recovered-deploy/assets/

for html in index.html recovered-deploy/index.html view/*/index.html; do
  sed -i -E \
    -e "s#(/recovered-deploy/|\./)assets/index-[A-Za-z0-9_-]+\.js#\1assets/$js#" \
    -e "s#(/recovered-deploy/|\./)assets/index-[A-Za-z0-9_-]+\.css#\1assets/$css#" \
    "$html"
done

echo "배포 번들: $js, $css"
grep -hE "assets/index-" index.html recovered-deploy/index.html view/*/index.html
