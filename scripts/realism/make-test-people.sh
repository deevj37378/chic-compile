#!/bin/zsh
# Ten varied, AI-generated adult test photos for the figure cut-out (all fully clothed).
# FLUX.2 klein 4B (Apache-2.0) through mflux on this Mac. Output: private/figure-tests/in/
export HF_HUB_OFFLINE=1
B=~/chic-ml/venv/bin/mflux-generate-flux2
out=private/figure-tests/in
gen() { [ -f $out/$1.png ] || $B -m flux2-klein-4b -q 8 --width 640 --height 1136 --steps 4 --seed $2 --prompt "$3 Full-length phone photo, whole body from head to feet in frame, natural candid snapshot, realistic." --output $out/$1.png 2>&1 | grep -iE "saved|error"; }
gen 01-dark-doorway 101 "A South Asian man in his thirties wearing a navy polo shirt and grey trousers stands at home in front of a dark open wooden doorway leading into an unlit room, indoor lamp light."
gen 02-messy-room 102 "A white woman in her twenties with a ponytail wearing a mustard sweater and blue jeans stands in a cluttered bedroom with clothes on a chair and shelves full of things behind her."
gen 03-towel-in-hand 103 "A Black woman in her forties wearing a green kurta and white churidar stands in a bathroom doorway holding a folded small towel in her right hand by her side."
gen 04-bare-feet 104 "An East Asian man in his twenties wearing a white t-shirt and black shorts stands barefoot on a wooden floor in a living room."
gen 05-glasses 105 "A South Asian woman in her fifties with grey hair in a bun and round glasses wearing a maroon cardigan over a cream blouse and a long navy skirt stands in a hallway."
gen 06-long-hair 106 "A Latina woman in her thirties with very long wavy black hair down to her waist wearing a fitted black dress and sandals stands against a plain beige wall."
gen 07-loose-clothes 107 "A Middle Eastern man in his forties wearing an oversized loose beige linen shirt and wide loose trousers stands on a balcony."
gen 08-larger-build 108 "A plus-size Black man in his thirties with a beard wearing a red hoodie and dark jeans and sneakers stands in a kitchen."
gen 09-light-skin-dim 109 "A pale red-haired woman in her twenties with freckles wearing a light blue shirt dress stands in a dim living room lit by one lamp in the evening."
gen 10-dark-skin-bright 110 "A dark-skinned South Sudanese woman in her thirties wearing a bright yellow top and white trousers stands outdoors in bright midday sun against a white wall."
