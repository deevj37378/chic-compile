#!/bin/zsh
# Realism test: views around a try-on result with FLUX.2 klein 4B (Apache-2.0) via mflux on this Mac.
#   scripts/realism/klein-turn.sh <src.jpg> <prefix> <angle...>
src=$1; prefix=$2; shift 2
out=private/realism/turn
for a in "$@"; do
  if [ $a -gt 0 ]; then side="her left side (the camera moves to the right of her)"; else side="her right side (the camera moves to the left of her)"; fi
  abs=${a#-}
  if [ $abs -ge 170 ]; then view="She is seen from directly behind: we see her back, the back of her hair, the back of the shirt and the back of the jeans and the heels of the loafers. Her face is not visible."
  elif [ $abs -ge 120 ]; then view="She is seen from behind at an angle, three-quarter back view, mostly her back and the back of her hair, her face turned away."
  elif [ $abs -ge 80 ]; then view="She is seen in full profile, exactly side-on."
  elif [ $abs -ge 50 ]; then view="She is seen in a three-quarter view."
  else view="She is seen from slightly to the side, a gentle quarter turn; her face still mostly towards the camera."; fi
  prompt="Rotate the camera $abs degrees around the same woman, towards $side. $view Same photograph style, same plain studio backdrop, same soft lighting, same camera height and distance, full body from head to shoes, same scale. Her face, hair, skin tone, body shape and height stay exactly the same. Exactly the same clothes: the same white shirt with thin grey stripes, rolled sleeves, worn untucked; the same dark blue skinny jeans; the same tan leather loafers. She stands naturally with arms relaxed. Photorealistic."
  ~/chic-ml/venv/bin/mflux-generate-flux2-edit -m flux2-klein-4b -q 8 --image-paths $src --width 576 --height 1024 --steps 4 --seed 7 --prompt "$prompt" --output $out/$prefix-az$a.png 2>&1 | grep -E "saved|Error|error" | head -2
done
