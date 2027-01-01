# Pairing-агент Bluetooth для сессий без GNOME (Hyprland/niri/Noctalia)
{ pkgs, ... }:
let
  # Агент нужен только в сессиях без GNOME: в GNOME уже регистрируется
  # gsd-bluetooth. BlueZ держит только одного default-агента, поэтому
  # фильтруем XDG_CURRENT_DESKTOP в обёртке: в GNOME выходим успешно,
  # иначе запускаем bluetoothctl с агентом NoInputNoOutput.
  #
  # systemd даёт stdin=/dev/null → bluetoothctl сразу quit и снимает агент;
  # конвейер с tail -f /dev/null держит stdin открытым, а default-agent и
  # pairable on включают сопряжение и сохранение link key.
  bluetoothAgent = pkgs.writeShellScript "bluetooth-pairing-agent" ''
    case ":$XDG_CURRENT_DESKTOP:" in
      *:GNOME:*) exit 0 ;;
    esac
    { printf 'default-agent\npairable on\n'; sleep 1; ${pkgs.coreutils}/bin/tail -f /dev/null; } | ${pkgs.bluez}/bin/bluetoothctl --agent NoInputNoOutput
  '';
in
{
  systemd.user.services.bluetooth-pairing-agent = {
    Unit = {
      Description = "Bluetooth Pairing Agent (NoInputNoOutput)";
    };
    Service = {
      ExecStart = "${bluetoothAgent}";
      Restart = "on-failure";
    };
    Install.WantedBy = [ "graphical-session.target" ];
  };
}
