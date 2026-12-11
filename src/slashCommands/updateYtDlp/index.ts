import { ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { createSlashCommand } from "../../command";
import { SlashCommand, CommandOption, OptionDataType } from "../../type";
import { updateytdlpError, updateytdlpSuccess } from "../../announcement";
import { updateYtDlp } from "../../ytDlp";

/**Init Command info */
const initCommandInfo: Readonly<SlashCommand> = {
    name: "updateytdlp",
    description: "Update yt-dlp to the latest version (fixes 'Requested format is not available').",
    nameLocalizations: {
        'zh-TW': '更新yt-dlp',
    },
    descriptionLocalizations: {
        'zh-TW': '將 yt-dlp 更新到最新版（播放出現格式不可用錯誤時使用）',
    }
}

/**Init Command option group info in order */
const initOptionInfoGroup: Readonly<Array<CommandOption>> = [];

/**Get OptionInfoGroup each child name */
function getOptionsName(): Array<string> {
    let optionsName: Array<string> = [];
    initOptionInfoGroup.forEach(optionInfo => {
        optionsName.push(optionInfo.name);
    });
    return optionsName
}

/**Create command */
export const command = createSlashCommand(initCommandInfo.name, initCommandInfo.description, initOptionInfoGroup);

if (initCommandInfo.nameLocalizations) {
    command.setNameLocalizations(initCommandInfo.nameLocalizations);
}
if (initCommandInfo.descriptionLocalizations) {
    command.setDescriptionLocalizations(initCommandInfo.descriptionLocalizations);
}

/**Command action */
export const action = async (data: ChatInputCommandInteraction, options: Array<OptionDataType>) => {
    // yt-dlp -U can take tens of seconds; defer to avoid the 3s interaction timeout
    await data.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await updateYtDlp();
    const prefix = result.ok ? updateytdlpSuccess : updateytdlpError;
    await data.editReply({ content: `${prefix}\n${result.message}` });
};

/**Get all `setName` string in the command in order  */
export const actionOption = getOptionsName();
