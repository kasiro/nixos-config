{ pkgs, ... }: {
  hardware.i2c.enable = true;   # i2c-dev + udev-правила на группу i2c
  environment.systemPackages = with pkgs; [ ddcutil ];
}
