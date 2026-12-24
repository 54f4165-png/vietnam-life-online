import type { PlayerAppearance } from './types';

export interface AvatarPreset {
  id: string;
  name: string;
  style: string;
  appearance: Omit<PlayerAppearance, 'displayName'>;
}

export const BUILTIN_AVATAR_ID = 'vlo-built-in';
const make = (id: string, name: string, style: string, gender: PlayerAppearance['gender'], hairStyle: PlayerAppearance['hairStyle'], shirtColor: string, pantsColor: string, shoeColor: string, hairColor: string, skinColor: string): AvatarPreset =>
  ({ id, name, style, appearance: { gender, hairStyle, shirtColor, pantsColor, shoeColor, hairColor, skinColor, faceTone: 0 } });

export const AVATAR_PRESETS: AvatarPreset[] = [
  make('minh','Minh','Đường phố','male','short','#305c9e','#263344','#e7e1d8','#252321','#c99572'),
  make('khang','Khang','Công sở','male','parted','#e6e9ed','#303943','#312723','#181818','#d6a57e'),
  make('huy','Huy','Thể thao','male','short','#a13e3e','#243a36','#eeeeea','#362a21','#b88360'),
  make('nam','Nam','Sinh viên','male','parted','#4b785d','#5c5c67','#d9c7ad','#25221f','#d5a37b'),
  make('phuc','Phúc','Dạo phố','male','short','#d9a542','#36404d','#37322e','#513729','#bc8b68'),
  make('linh','Linh','Dạo phố','female','long','#b75c79','#3b455c','#f0e8df','#392b25','#e0b38e'),
  make('mai','Mai','Công sở','female','bun','#e7dfcf','#344150','#4b302b','#252320','#d3a17d'),
  make('thao','Thảo','Thể thao','female','ponytail','#517779','#34343b','#e7e7e2','#4b3125','#c58d69'),
  make('vy','Vy','Sinh viên','female','long','#9b8ec5','#526e84','#e0d6bd','#583a29','#e6b896'),
  make('an','An','Thường ngày','female','bun','#e2ae51','#775344','#433831','#252321','#b98663'),
];

export function matchesAvatarPreset(appearance: PlayerAppearance, preset: AvatarPreset): boolean {
  return Object.entries(preset.appearance).every(([k,v]) => appearance[k as keyof PlayerAppearance] === v);
}
