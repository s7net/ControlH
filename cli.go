package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"strconv"

	"hector/backend/config"
	"hector/backend/services"
)

// ctrlh looks for this text in the program before it runs a command: an older
// build ignores its arguments and would start a second panel.
const usage = "usage: hector https|allow|ranges"

// command runs one of ctrlh's commands in the panel's folder. They check and
// save settings, the panel reads them when it starts.
func command(args []string) error {
	log.SetOutput(io.Discard) // the errors below say it all
	config.Load()
	switch {
	case args[0] == "https" && len(args) == 4 && args[1] == "letsencrypt":
		port, _ := strconv.Atoi(args[3])
		return services.TLSSet(services.TLSConfig{Mode: args[1], Domain: args[2], Port: port}, "", "")
	case args[0] == "https" && len(args) == 5:
		port, _ := strconv.Atoi(args[4])
		cert, err := os.ReadFile(args[2])
		if err != nil {
			return err
		}
		key, err := os.ReadFile(args[3])
		if err != nil {
			return err
		}
		return services.TLSSet(services.TLSConfig{Mode: args[1], Port: port}, string(cert), string(key))
	case args[0] == "ranges" && len(args) == 2:
		fmt.Print(services.Ranges(args[1]))
		return nil
	case args[0] == "allow" && len(args) == 2:
		return services.AllowSet(args[1], services.Ranges(args[1]))
	case args[0] == "allow" && len(args) == 3:
		text, err := os.ReadFile(args[2])
		if err != nil {
			return err
		}
		return services.AllowSet(args[1], string(text))
	}
	return errors.New(usage)
}
