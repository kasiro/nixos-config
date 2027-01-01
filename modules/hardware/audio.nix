# Звук — PipeWire
{ ... }:
{
  security.rtkit.enable = true;
  # services.pulseaudio.enable = false;
  services.pipewire = {
    enable = true;
    alsa.enable = true;
    alsa.support32Bit = true;
    pulse.enable = true;
    wireplumber.enable = true;
  };

  # Общие настройки Bluetooth-аудио для всех сессий (GNOME/Hyprland/Niri).
  # Ручной ~/.config/wireplumber/.../51-ryoku-bluetooth.conf переименован в .bak,
  # иначе он перекрывал эти ключи по приоритету.
  services.pipewire.wireplumber.extraConfig."10-bluetooth" = {
    "monitor.bluez.properties" = {
      "bluez5.enable-sbc-xq" = true;
      "bluez5.enable-msbc" = true;
      "bluez5.enable-hw-volume" = true;
      "bluez5.hfphsp-backend" = "native";
      "bluez5.codecs" = [ "ldac" "aptx_hd" "aptx" "sbc_xq" "aac" "sbc" ];
    };
    "wireplumber.settings" = {
      "bluetooth.autoswitch-to-headset-profile" = false;
      "bluetooth.profile-preference" = "quality";
    };
  };
}
