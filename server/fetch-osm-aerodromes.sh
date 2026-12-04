#!/bin/bash
# usage: fetch-osm-aerodromes.sh name "bbox s,w,n,e"  (retries over mirrors)
name=$1; bb=$2
Q="[out:json][timeout:250];(way[\"aeroway\"~\"^(taxiway|apron|aerodrome|terminal|hangar|control_tower|taxilane|parking_position|helipad)\$\"]($bb);way[\"building\"=\"hangar\"]($bb);relation[\"aeroway\"~\"^(aerodrome|apron|terminal)\$\"]($bb);node[\"aeroway\"~\"^(holding_position|parking_position|helipad|control_tower)\$\"]($bb););out geom tags;"
for try in 1 2 3 4; do
for u in https://overpass.openstreetmap.fr/api/interpreter https://maps.mail.ru/osm/tools/overpass/api/interpreter https://overpass-api.de/api/interpreter; do
  curl -s -m 280 -A "nppl-insider-chart-build/1.0" -o $name.json -w "$name %{http_code} %{size_download} $u\n" --data-urlencode "data=$Q" $u
  head -c 1 $name.json | grep -q '{' && tail -c 3 $name.json | grep -q '}' && exit 0
done; sleep $((try*10)); done
exit 1
