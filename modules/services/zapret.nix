{ ... }:
{
  disabledModules = [
    "services/networking/zapret2.nix"
  ];

  services.zapret2 = {
    enable = true;

    # Список доступных пресетов (строки!)
    presets = [ "general" "general-ts" "youtube" "discord" ];

    # Какой из них включить при первой загрузке
    defaultPreset = "general";
  };
}