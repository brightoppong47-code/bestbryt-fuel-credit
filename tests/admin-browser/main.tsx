import React from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter} from "react-router-dom";
import {Toaster} from "sonner";
import SettingsPage from "../../src/pages/settings/page";
import "../../src/index.css";
createRoot(document.getElementById("root")!).render(<BrowserRouter><SettingsPage/><Toaster/></BrowserRouter>);
