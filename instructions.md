# Instructions

## LOCAL

### Setup SSH

```bash
ssh-keygen -t ed25519
ssh-copy-id pi@192.168.4.235
ssh pi@192.168.4.235
```

### Local SSH Access

```bash
ssh pi@192.168.4.235
```

### Local SSH Update / Deploy to PI

```bash
sudo node /opt/caci/app/deploy/run.mjs
```

### Local SSH update claude key

```bash
sudo pico /etc/caci/caci.env
// update ANTHROPIC_API_KEY=sk-a...
sudo systemctl restart caci
```

### Local HTTP

```
http://192.168.4.235:8080/
```

## REMOTE

```
http://raspberrypi.lonk-chroma.ts.net:8080/
```

## TESTING

### Admin

Login as AndyMonis / FruityPudding (The first account registered to CaCi is the admin account) currently. 

* Open browser tools
  * List user accounts 
    * fetch('/api/users').then(r => r.json()).then(console.log)

### Hydra Ride

#### User mark / qwerty...

Mark is the leader of the Hydra Ride group. He creates a caci account and the initial shared brain. 

#### User james / qwerty...

James is a member of the Hydra Ride group. He joins the shared brain created by Mark.

#### User gavin / qwerty...

Gav is a member of the Hydra Ride group. He joins the shared brain created by Mark.

#### User rider1 / qwerty...

