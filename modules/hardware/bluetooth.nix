# Bluetooth: backport-патч BlueZ 5.87 для загрузки удалённых SEP из кэша A2DP
# (b7d71e5, fixes bluez#2285; без него A2DP падает с Device or resource busy).
{ pkgs, ... }:
{
  hardware.bluetooth.package = pkgs.bluez.overrideAttrs (old: {
    patches = (old.patches or []) ++ [ ./bluez-5.87-a2dp-sep.patch ];
  });
}
