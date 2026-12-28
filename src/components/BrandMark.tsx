import { useId } from "react";

interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 24 }: BrandMarkProps) {
  const gradId = useId();

  return (
    <svg
      className="brand-mark"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={gradId} cx="50%" cy="34%" r="70%">
          <stop offset="0%" stopColor="#181E29" />
          <stop offset="100%" stopColor="#0E1117" />
        </radialGradient>
      </defs>
      <circle cx="512" cy="512" r="345" fill={`url(#${gradId})`} />
      <g>
        <path d="M 530.84 32.37 A 480 480 0 0 1 735.49 87.21 L 672.17 207.56 A 344 344 0 0 0 525.51 168.27 Z" fill="#14D9C5" />
        <path d="M 768.13 106.05 A 480 480 0 0 1 917.95 255.87 L 802.93 328.44 A 344 344 0 0 0 695.56 221.07 Z" fill="#22D97A" />
        <path d="M 936.79 288.51 A 480 480 0 0 1 991.63 493.16 L 855.73 498.49 A 344 344 0 0 0 816.44 351.83 Z" fill="#7CE02B" />
        <path d="M 991.63 530.84 A 480 480 0 0 1 936.79 735.49 L 816.44 672.17 A 344 344 0 0 0 855.73 525.51 Z" fill="#E8C91C" />
        <path d="M 917.95 768.13 A 480 480 0 0 1 768.13 917.95 L 695.56 802.93 A 344 344 0 0 0 802.93 695.56 Z" fill="#F7921E" />
        <path d="M 735.49 936.79 A 480 480 0 0 1 530.84 991.63 L 525.51 855.73 A 344 344 0 0 0 672.17 816.44 Z" fill="#F5543A" />
        <path d="M 493.16 991.63 A 480 480 0 0 1 288.51 936.79 L 351.83 816.44 A 344 344 0 0 0 498.49 855.73 Z" fill="#F03878" />
        <path d="M 255.87 917.95 A 480 480 0 0 1 106.05 768.13 L 221.07 695.56 A 344 344 0 0 0 328.44 802.93 Z" fill="#D946EF" />
        <path d="M 87.21 735.49 A 480 480 0 0 1 32.37 530.84 L 168.27 525.51 A 344 344 0 0 0 207.56 672.17 Z" fill="#9353F7" />
        <path d="M 32.37 493.16 A 480 480 0 0 1 87.21 288.51 L 207.56 351.83 A 344 344 0 0 0 168.27 498.49 Z" fill="#4F6BF7" />
        <path d="M 106.05 255.87 A 480 480 0 0 1 255.87 106.05 L 328.44 221.07 A 344 344 0 0 0 221.07 328.44 Z" fill="#229BF7" />
        <path d="M 288.51 87.21 A 480 480 0 0 1 493.16 32.37 L 498.49 168.27 A 344 344 0 0 0 351.83 207.56 Z" fill="#0DC4E8" />
      </g>
      <g fill="#FFFFFF" fillRule="evenodd">
        <path d="M 462 350 L 496 288 L 530 350 L 530 374 L 624 374 L 606 420 L 530 420 L 530 450 L 596 450 L 578 494 L 530 494 L 530 548 A 100 100 0 1 1 462 548 Z M 496 594 A 44 44 0 1 0 496 682 A 44 44 0 1 0 496 594 Z" />
      </g>
    </svg>
  );
}
