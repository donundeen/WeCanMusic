// Handle storage and retreival of data

const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

class Persistence  {

    constructor(options){   
        this.persistenceDir = "persistence";
        this.db = false;
        if(options.db){
            this.db = options.db;
        }
        if(options.persistenceDir){
            this.persistenceDir = options.persistenceDir;
        }
    }

    generateFilename(name){
        return this.persistenceDir + "/"+name+".json";
    }


    getJSON(name){
        let path = this.generateFilename(name);
        try{
            const datastring = fs.readFileSync(path);
            let data = JSON.parse(datastring);        
            return data;
        }catch(e){
            this.db?.log?.( "file load error ", e);
            return false;
        }
    }

    saveJSON(name, json){
        let path = this.generateFilename(name);
        const temp = this.persistenceDir + "/." + randomUUID();
        try {
            fs.mkdirSync(this.persistenceDir, { recursive: true });
            fs.writeFileSync(temp, JSON.stringify(json, null, 2), { flag: "wx" });
            fs.renameSync(temp, path);
            this.db?.log?.( 'Data successfully saved to disk');
            return true;
        } catch (error) {
            try { fs.unlinkSync(temp); } catch { /* No temporary file to remove. */ }
            this.db?.log?.( 'An error has occurred ', error);
            return false;
        }
    }
}

module.exports = Persistence;