// What each angle asks the AI for. Tested with FLUX 3 Klein on 27 Dec 2026:
// saying where the front design ends up works, "move the camera 45 degrees" does almost nothing.
const SAME = ' The picture shows the product only once, never a second copy. It is the same product: same shape, size, colours, material, pattern and any text or logo on it. ' +
  'Do not redesign it, and do not add parts such as a stand, or remove parts. Realistic photo. ' +
  'Leave out any advertising text, size lines, arrows and small inset pictures around the product.';
const WHOLE = ' The whole product fits in the picture with some space around it.';

// Not an angle: the photo stays as it is and only gets the watermark. For size guides.
export const KEEP = 'keep';

export const ANGLES = {
  left: {
    label: 'Left side',
    prompt: 'Turn the product on the spot 50 degrees so it shows a three-quarter view of its left side. The front design is no longer in the middle: it has moved toward the right edge and looks narrower. The left side, hidden before, now fills most of the view.',
  },
  right: {
    label: 'Right side',
    prompt: 'Turn the product on the spot 50 degrees so it shows a three-quarter view of its right side. The front design is no longer in the middle: it has moved toward the left edge and looks narrower. The right side, hidden before, now fills most of the view.',
  },
  tilt: {
    label: 'Tilted',
    prompt: 'New photo of the same product, tilted. If it stands in the photo, it leans about 20 degrees to one side. If it lies flat in the photo, it stays flat and is turned about 40 degrees on the surface. Seen from slightly above.',
    wall: 'New photo of the same product hanging on the wall, seen from below and from the left: the camera is low and tilted, so the product is seen at a clear angle and its lower edge is nearer to us.',
  },
  top: {
    label: 'From above',
    prompt: 'Show the product in this photo from a new camera position: the camera is high above and looks down at it at a steep angle, so its top is clearly visible.',
    wall: 'New photo of the same product hanging on the wall, seen from high up near the ceiling: the camera looks down at it at a steep angle, so its top edge is nearer to us.',
  },
  close: {
    label: 'Close-up',
    prompt: 'Extreme close-up macro photo of one part of the same product, from 10 cm away at an angle. Only a part of the product is in the picture and it runs off the edges. The material and small details are sharp, the rest is softly out of focus.',
  },
  flat: {
    label: 'Flat lay',
    prompt: 'New photo of the same product lying flat on the surface, photographed from directly overhead at 90 degrees, flat lay.',
  },
  back: {
    label: 'Back',
    guess: true,
    prompt: 'New photo of the same product from behind. The product is turned 180 degrees, so we see its plain back and not the front design.',
  },
};

const SAME_PLACE = ' This is a second photo taken in the same room, but from another spot, so the background is clearly different from the first photo: windows, walls, furniture and other things are in other positions or out of view, and the lines of the surface run in another direction.';
const NEW_PLACE = (text) => ` Also change the background: the product is now in a different real place${text ? `: ${text}` : ' that suits it, with other furniture and colours'}. The light and shadows on the product fit the new place.`;

// Blur made like a real lens does it: by distance, never over the product itself.
export const LENS = {
  off: ' Focus: everything in the picture is sharp.',
  light: ' Focus: the whole product is sharp from front to back. The background is only slightly soft, like a phone photo.',
  medium: ' Focus: the whole product is sharp from front to back. The background is naturally out of focus, like a 50 mm camera lens at f/2.8: the blur grows with distance, the surface is sharp next to the product and slowly gets softer toward the back and the front edge of the picture.',
  strong: ' Focus: the whole product is sharp from front to back. The background is strongly out of focus, like an 85 mm portrait lens at f/1.8: only soft shapes and colours remain far behind the product, the surface is sharp next to the product and quickly gets softer behind and in front of it.',
};
const ON_WALL = ' The product hangs flat on a wall, the way it is used. It does not stand or lie on a table or shelf.';

export function promptFor(angle, { background, lens, wall }) {
  const a = ANGLES[angle];
  return ((wall && a.wall) || a.prompt)
    + (wall && angle !== 'flat' && angle !== 'back' ? ON_WALL : '')
    + (background.mode === 'new' ? NEW_PLACE(background.text) : SAME_PLACE)
    + (angle === 'close' ? '' : WHOLE + LENS[lens]) + SAME;
}
