{ inputs, ... }:
{
  imports = [
    inputs.zapret2-nix.nixosModules.default
  ];

  disabledModules = [ "services/networking/zapret2.nix" ];

  services.zapret2 = {
    enable = true;

    # Список доступных пресетов (строки!)
    presets = [ "general" "general-ts" "youtube" "discord" ];

    # Какой из них включить при первой загрузке
    defaultPreset = "general";
    
    # Явно указываем UDP-порты, которые будут перенаправляться в zapret2.
    # Это требуется, так как пресет discord использует широкий фильтр.
    firewall.ports.udp = [ "443" "50000-65535" ];
  };
}
