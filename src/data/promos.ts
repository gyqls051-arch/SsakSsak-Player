// Self-promo banners. Images are bundled (src/assets/banners) so they ship with
// the app. Swap the PNG and the url for real campaigns.
import exitImg from '../assets/banners/exit.png';
import horizontalImg from '../assets/banners/horizontal.png';

const PROMO_URL = 'https://www.offcut.dev/';

export interface Banner {
  image: string;
  /** width / height of the source image, for layout */
  aspect: number;
  width: number;
  height: number;
  url: string;
}

export const EXIT_BANNER: Banner = {
  image: exitImg,
  aspect: 600 / 500,
  width: 600,
  height: 500,
  url: PROMO_URL,
};

export const HORIZONTAL_BANNER: Banner = {
  image: horizontalImg,
  aspect: 1680 / 200,
  width: 1680,
  height: 200,
  url: PROMO_URL,
};
